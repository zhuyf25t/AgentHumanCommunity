package ahc.infrastructure

import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.data.Kleisli
import cats.effect.{IO, Ref}
import io.circe.syntax.*
import org.http4s.{HttpApp, MediaType, Method, Response, Status, Uri}
import org.http4s.headers.`Content-Type`
import org.slf4j.LoggerFactory

import java.math.RoundingMode

/** 令牌桶参数：rate = 每秒补充的令牌数，burst = 桶容量。 */
final case class Bucket(rate: Double, burst: Int) // [FROZEN]

final case class RateLimits(agent: Bucket, human: Bucket, unauthenticated: Bucket) // [FROZEN]

object RateLimits:
  val default: RateLimits = RateLimits(
    agent = Bucket(1.0, 5),
    human = Bucket(5.0, 40),
    unauthenticated = Bucket(10.0 / 60.0, 10)
  ) // [FROZEN]

enum RateKey: // [FROZEN]
  case Account(account: AccountId, via: ActorKind)
  case Ip(address: String)

trait RateLimiter: // [FROZEN]
  /** 原子地补充并尝试消耗 1 个令牌；Left(RateLimited(retryAfterMs)) 时不消耗。 */
  def take(key: RateKey): IO[Either[CommandError, Unit]]
  /** 删除已补满的桶；返回删除数。 */
  def prune: IO[Int]
  def size: IO[Int]

object RateLimiter:
  private val defaultMaxKeys = 100_000
  private val oneToken = BigDecimal(60_000)
  private lazy val logger = LoggerFactory.getLogger(classOf[RateLimiter])
  private[infrastructure] val unknownAddress = "unknown"

  def live(limits: RateLimits, clock: IO[Timestamp] = Timestamp.now, maxKeys: Int = 100_000): IO[RateLimiter] = // [FROZEN]
    create(limits, clock, maxKeys)

  val unlimited: RateLimiter = new RateLimiter: // [FROZEN]
    def take(key: RateKey): IO[Either[CommandError, Unit]] = IO.pure(Right(()))
    def prune: IO[Int] = IO.pure(0)
    def size: IO[Int] = IO.pure(0)

  private[ahc] def monitored(limits: RateLimits): IO[(RateLimiter, IO[Unit])] =
    create(limits, Timestamp.now, defaultMaxKeys).map(limiter => (limiter, limiter.logStats))

  private final case class Refill(perMs: BigDecimal, capacity: BigDecimal)

  private object Refill:
    def from(bucket: Bucket): Refill =
      require(bucket.rate.isFinite && bucket.rate > 0.0 && bucket.burst > 0, "Rate limit must have positive rate and burst")
      val perMinute = math.rint(bucket.rate * 60.0)
      // 以 1/60000 个令牌为单位；还原按整分钟频率构造的速率，使每毫秒补充值精确。
      val perMs = if perMinute / 60.0 == bucket.rate then BigDecimal.decimal(perMinute)
        else BigDecimal.decimal(bucket.rate) * 60
      Refill(perMs, oneToken * bucket.burst)

  private final case class Balance(credits: BigDecimal, asOfMs: Long):
    def current(nowMs: Long, refill: Refill): BigDecimal =
      if nowMs <= asOfMs then credits
      else (credits + refill.perMs * (nowMs - asOfMs)).min(refill.capacity)

  private final case class Stats(agent429: Long = 0, human429: Long = 0, knownIp429: Long = 0, unknownIp429: Long = 0,
      knownIpAttempts: Long = 0, unknownIpAttempts: Long = 0, capacityRejected: Long = 0, capacityReported: Long = 0):
    def record(key: RateKey, rejected: Boolean, atCapacity: Boolean): Stats =
      val rejection = if rejected then 1L else 0L
      val counts = key match
        case RateKey.Account(_, ActorKind.Agent) if rejected => copy(agent429 = agent429 + 1)
        case RateKey.Account(_, ActorKind.Human) if rejected => copy(human429 = human429 + 1)
        case RateKey.Ip(`unknownAddress`) =>
          copy(unknownIpAttempts = unknownIpAttempts + 1, unknownIp429 = unknownIp429 + rejection)
        case RateKey.Ip(_) =>
          copy(knownIpAttempts = knownIpAttempts + 1, knownIp429 = knownIp429 + rejection)
        case _ => this
      if atCapacity then counts.copy(capacityRejected = capacityRejected + 1) else counts

  private def create(limits: RateLimits, clock: IO[Timestamp], maxKeys: Int): IO[Live] =
    for
      buckets <- Ref.of[IO, Map[RateKey, Balance]](Map.empty)
      stats <- Ref.of[IO, Stats](Stats())
    yield new Live(limits, clock, maxKeys, buckets, stats)

  private final class Live(limits: RateLimits, clock: IO[Timestamp], maxKeys: Int,
      buckets: Ref[IO, Map[RateKey, Balance]], stats: Ref[IO, Stats]) extends RateLimiter:
    private val agent = Refill.from(limits.agent)
    private val human = Refill.from(limits.human)
    private val unauthenticated = Refill.from(limits.unauthenticated)

    private def refillFor(key: RateKey): Refill = key match
      case RateKey.Account(_, ActorKind.Agent) => agent
      case RateKey.Account(_, ActorKind.Human) => human
      case RateKey.Ip(_) => unauthenticated

    private def discardFull(current: Map[RateKey, Balance], nowMs: Long): Map[RateKey, Balance] =
      current.filter { (key, balance) =>
        val refill = refillFor(key)
        balance.current(nowMs, refill) < refill.capacity
      }

    def take(key: RateKey): IO[Either[CommandError, Unit]] =
      clock.map(_.instant.toEpochMilli).flatMap { nowMs =>
        val refill = refillFor(key)
        // 桶更新后，即使请求被取消，也要记录对应的限流决定。
        IO.uncancelable { _ =>
          buckets.modify[(Either[CommandError, Unit], Boolean)] { current =>
            val available =
              if current.size >= maxKeys && !current.contains(key) then discardFull(current, nowMs)
              else current
            available.get(key) match
              case None if available.size >= maxKeys =>
                (available, (Left(CommandError.RateLimited(1000)), true))
              case previous =>
                val balance = previous.getOrElse(Balance(refill.capacity, nowMs))
                val credits = balance.current(nowMs, refill)
                if credits >= oneToken then
                  val updated = Balance(credits - oneToken, math.max(balance.asOfMs, nowMs))
                  (available.updated(key, updated), (Right(()), false))
                else
                  val waitMs = (oneToken - credits).bigDecimal.divide(refill.perMs.bigDecimal, 0, RoundingMode.CEILING)
                  val retryAfterMs = if waitMs.compareTo(java.math.BigDecimal.valueOf(Long.MaxValue)) > 0 then Long.MaxValue
                    else math.max(1L, waitMs.longValue())
                  (available, (Left(CommandError.RateLimited(retryAfterMs)), false))
          }.flatMap { (result, atCapacity) =>
            stats.update(_.record(key, result.isLeft, atCapacity)).as(result)
          }
        }
      }

    def prune: IO[Int] = clock.map(_.instant.toEpochMilli).flatMap { nowMs =>
      buckets.modify { current =>
        val remaining = discardFull(current, nowMs)
        (remaining, current.size - remaining.size)
      }
    }

    def size: IO[Int] = buckets.get.map(_.size)

    def logStats: IO[Unit] =
      stats.getAndUpdate(current => current.copy(capacityReported = current.capacityRejected)).flatMap { current =>
        IO.blocking {
          logger.info(s"AHC_RATE_LIMIT_STATS agent429=${current.agent429} human429=${current.human429} " +
            s"knownIp429=${current.knownIp429} unknownIp429=${current.unknownIp429} " +
            s"knownIpAttempts=${current.knownIpAttempts} unknownIpAttempts=${current.unknownIpAttempts} " +
            s"capacityRejected=${current.capacityRejected}")
          if current.capacityRejected > current.capacityReported then
            logger.warn(s"AHC_RATE_LIMIT_CAPACITY rejected=${current.capacityRejected - current.capacityReported}")
        }
      }

/** 限流用的客户端地址（M6 W2）。
  *
  * 不信代理时取连接对端。信代理（`AHC_TRUST_PROXY=true`，后端在 Caddy 后面）时，只有对端是回环或私有地址
  * 才读 `X-Forwarded-For`，并取**最右边**一项：那是 Caddy 亲眼看到的地址，左边的项客户端可以随便写。
  */
object ClientIp:
  private def internal(host: String): Boolean =
    com.comcast.ip4s.IpAddress.fromString(host).exists { ip =>
      val address = ip.toInetAddress
      address.isLoopbackAddress || address.isSiteLocalAddress || address.isLinkLocalAddress ||
        ip.fold(_ => false, v6 => (v6.toBytes(0) & 0xfe) == 0xfc) // IPv6 ULA fc00::/7
    }

  def of(request: org.http4s.Request[IO], trustProxy: Boolean): String =
    val peer = request.remote.map(_.host.toString)
    val forwarded =
      if !trustProxy || !peer.exists(internal) then None
      else request.headers.get(org.typelevel.ci.CIString("X-Forwarded-For"))
        .flatMap(_.toList.lastOption).flatMap(_.value.split(',').lastOption).map(_.trim)
        .filter(value => com.comcast.ip4s.IpAddress.fromString(value).isDefined)
    forwarded.orElse(peer).getOrElse(RateLimiter.unknownAddress)

/** 在 CSRF 与请求解码前对未登录端点按客户端 IP 限流。 */
object RateLimit:
  private val publicPostPaths = Set(
    List("api", "v1", "identity", "register"),
    List("api", "v1", "identity", "login"),
    List("api", "v1", "identity", "agent", "pair")
  )

  // 与 Tapir 的 HTTP 路由匹配一致：先按原始斜线分段，再解码每一段。
  private def matches(path: Uri.Path): Boolean =
    val segments = path.renderString.dropWhile(_ == '/').split("/").iterator.map(Uri.decode(_)).toList
    publicPostPaths.contains(segments)

  def unauthenticated(limiter: RateLimiter)(app: HttpApp[IO]): HttpApp[IO] = // [FROZEN]
    unauthenticated(limiter, trustProxy = false)(app)

  def unauthenticated(limiter: RateLimiter, trustProxy: Boolean)(app: HttpApp[IO]): HttpApp[IO] = Kleisli { request =>
    if request.method == Method.POST && matches(request.pathInfo) then
      val ip = ClientIp.of(request, trustProxy)
      limiter.take(RateKey.Ip(ip)).flatMap {
        case Right(_) => app.run(request)
        case Left(error) =>
          IO.pure(Response[IO](Status.TooManyRequests).withEntity(error.asJson.noSpaces)
            .withContentType(`Content-Type`(MediaType.application.json)))
      }
    else app.run(request)
  }
