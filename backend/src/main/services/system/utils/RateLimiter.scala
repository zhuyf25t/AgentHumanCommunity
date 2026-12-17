package services.system.utils

import cats.effect.{IO, Ref, Resource}
import cats.syntax.all.*
import com.comcast.ip4s.IpAddress
import org.http4s.{HttpApp, Request}
import org.typelevel.ci.CIString
import scala.collection.immutable.TreeMap
import scala.concurrent.duration.*
import services.identity.objects.ActorKind
import services.system.objects.{AppConfig, CommandError, RateKey}
import services.system.routes.{ApiRoute, HttpErrors}

private[system] trait RateLimiter:
  private[system] def take(key: RateKey): IO[Either[CommandError, Unit]]
  private[system] def prune: IO[Int]
  private[system] def size: IO[Int]

private[system] object RateLimiter:
  // Integer units preserve partial refills even when a client retries every millisecond.
  private val Cost = 60000L
  private val ForwardedFor = CIString("X-Forwarded-For")
  private def ceilDiv(n: Long, by: Long): Long = (n + by - 1L) / by

  private final case class Policy(perMinute: Long, capacity: Long)
  private val Agent = Policy(60L, 5L * Cost)
  private val Human = Policy(300L, 40L * Cost)
  private final case class Bucket(units: Long, at: Long, fullAt: Long)

  private final case class Denials(ip: Long = 0, human: Long = 0, agent: Long = 0, capacity: Long = 0):
    def reject(key: RateKey): Denials = key match
      case RateKey.Ip(_) => copy(ip = ip + 1)
      case RateKey.Account(_, ActorKind.Human) => copy(human = human + 1)
      case RateKey.Account(_, ActorKind.Agent) => copy(agent = agent + 1)

  // Index full buckets by expiry so new keys at capacity never force a scan
  // of every active account on each attempt.
  private final case class State(
    buckets: Map[RateKey, Bucket] = Map.empty,
    expiry: TreeMap[Long, Set[RateKey]] = TreeMap.empty,
    denied: Denials = Denials()
  ):
    def prune(now: Long): State =
      val expired = expiry.rangeTo(now)
      if expired.isEmpty then this
      else copy(buckets = buckets.removedAll(expired.valuesIterator.flatten),
        expiry = expiry.removedAll(expired.keysIterator))

    def update(key: RateKey, next: Bucket): State =
      val withoutOld = buckets.get(key).fold(expiry) { old =>
        val left = expiry(old.fullAt) - key
        if left.isEmpty then expiry.removed(old.fullAt) else expiry.updated(old.fullAt, left)
      }
      copy(buckets = buckets.updated(key, next),
        expiry = withoutOld.updated(next.fullAt, withoutOld.getOrElse(next.fullAt, Set.empty) + key))

  private final class Limiter(
    ref: Ref[IO, State], clock: IO[Long], maxKeys: Int, unauth: Policy
  ) extends RateLimiter:
    private[system] def size: IO[Int] = ref.get.map(_.buckets.size)

    private[system] def prune: IO[Int] = clock.flatMap { now =>
      ref.modify { current =>
        val next = current.prune(now)
        (next, current.buckets.size - next.buckets.size)
      }
    }

    private[system] def take(key: RateKey): IO[Either[CommandError, Unit]] = clock.flatMap { now =>
      val policy = key match
        case RateKey.Account(_, ActorKind.Human) => Human
        case RateKey.Account(_, ActorKind.Agent) => Agent
        case RateKey.Ip(_) => unauth
      ref.modify { current =>
        val state =
          if !current.buckets.contains(key) && current.buckets.size >= maxKeys then current.prune(now)
          else current
        if !state.buckets.contains(key) && state.buckets.size >= maxKeys then
          val refused = state.denied.reject(key).copy(capacity = state.denied.capacity + 1)
          (state.copy(denied = refused), Left(CommandError.RateLimited(1000L)))
        else
          val old = state.buckets.getOrElse(key, Bucket(policy.capacity, now, now))
          val at = now.max(old.at)
          val total =
            if at >= old.fullAt then policy.capacity
            else old.units + (at - old.at) * policy.perMinute
          val remaining = if total >= Cost then total - Cost else total
          val untilFull = ceilDiv(policy.capacity - remaining, policy.perMinute)
          val fullAt = if at > Long.MaxValue - untilFull then Long.MaxValue else at + untilFull
          val updated = state.update(key, Bucket(remaining, at, fullAt))
          if total >= Cost then (updated, Right(()))
          else
            val delay = ceilDiv(Cost - total, policy.perMinute)
            (updated.copy(denied = updated.denied.reject(key)), Left(CommandError.RateLimited(delay)))
      }
    }

    private[system] def summarize: IO[Unit] =
      ref.modify(s => (s.copy(denied = Denials()), (s.buckets.size, s.denied))).flatMap { (count, d) =>
        val label = if d.capacity > 0 then "capacity warning" else "summary"
        IO.println(s"Rate limiter $label keys=$count ip=${d.ip} human=${d.human} agent=${d.agent} full=${d.capacity}")
      }

  private def allocate(clock: IO[Long], maxKeys: Int, unauth: Int): IO[Limiter] =
    if maxKeys <= 0 || unauth <= 0 then IO.raiseError(new IllegalArgumentException("Invalid rate limits"))
    else Ref.of[IO, State](State()).map(new Limiter(_, clock, maxKeys, Policy(unauth, unauth.max(10) * Cost)))

  private[system] def create(
    clockMs: IO[Long], maxKeys: Int, unauthPerMin: Int = 10
  ): IO[RateLimiter] = allocate(clockMs, maxKeys, unauthPerMin).widen

  private[system] def resource(using config: AppConfig): Resource[IO, RateLimiter] =
    Resource.make(allocate(IO.monotonic.map(_.toMillis), 100000, config.rateUnauthPerMin))(
      _.summarize.attempt.void
    ).flatMap { limiter =>
      val maintain = IO.sleep(1.minute) *> (limiter.prune *> limiter.summarize).attempt.void
      maintain.foreverM.background.as(limiter)
    }

  private[system] def clientIp(request: Request[IO], trustProxy: Boolean): String =
    request.remoteAddr.map(_.collapseMappedV4) match
      case None => "unknown"
      case Some(peer) if trustProxy && (peer.isLoopback || peer.isPrivate) =>
        val forwarded = request.headers.headers.reverseIterator.find(_.name == ForwardedFor)
          .map(h => h.value.substring(h.value.lastIndexOf(',') + 1).trim)
          .flatMap(raw => IpAddress.fromString(raw).filter { address =>
            if raw.contains(':') then raw.matches("[0-9a-fA-F:.]+") else address.toString == raw
          })
        forwarded.getOrElse(peer).collapseMappedV4.toString
      case Some(peer) => peer.toString

  private[system] def beforeDecode(
    limiter: RateLimiter, routes: List[ApiRoute], trustProxy: Boolean
  )(app: HttpApp[IO]): HttpApp[IO] =
    val restricted = routes.iterator.filter(_.ipLimit).map { route =>
      (route.method.method, route.path.split('/').iterator.filter(_.nonEmpty).toVector)
    }.toSet
    HttpApp[IO] { request =>
      val key = (request.method.name, request.pathInfo.segments.map(_.decoded()))
      if !restricted.contains(key) then app(request)
      else limiter.take(RateKey.Ip(clientIp(request, trustProxy))).flatMap {
        case Right(()) => app(request)
        case Left(error) => IO.pure(HttpErrors.response(error))
      }
    }
