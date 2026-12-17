package services.system

import cats.effect.{IO, Ref, Resource}
import cats.syntax.all.*
import com.comcast.ip4s.*
import io.circe.{Decoder, Json}
import io.circe.parser.{decode, parse}
import java.io.IOException
import java.net.URI
import java.net.http.{HttpClient, HttpRequest, HttpResponse, WebSocket}
import java.time.Duration
import java.util.concurrent.{CompletableFuture, CompletionStage, LinkedBlockingQueue, TimeUnit}
import org.http4s.{Header, Headers, HttpApp, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString
import scala.jdk.CollectionConverters.*
import services.realtime.objects.{PageGrant, ServerFrame}
import services.system.BoundaryHttp.*
import services.system.api.Transactions
import services.system.objects.{AppConfig, DeploymentMode}
import services.system.routes.ApiRouter
import services.system.utils.{Database, HttpServer, RateLimiter}
import services.world.CampusFixtures
import services.world.api.AdvanceWorldMessage

/** One private database, one campus and one set of business runtimes. The limiter's
  * clock is the only clock under test control. World operations use their real clocks.
  */
private[services] object BoundaryHttp:
  type Fields = List[(String, String)]
  val csrf: Fields = List("X-AHC-CSRF" -> "1")
  val origin = "http://localhost:5173"
  def pilot(lease: String): Fields = List("X-AHC-Pilot" -> lease)

  final case class Reply(status: Int, body: String, cookies: List[String], noStore: Boolean = false):
    override def toString: String = s"HTTP $status"
    def json: Json = parse(body).fold(_ => throw new AssertionError(s"HTTP $status expected JSON"), identity)
    def read[A: Decoder]: A = decode[A](body).fold(_ => throw new AssertionError(s"HTTP $status schema mismatch"), identity)

  /** The JDK may deliver a text frame in fragments. Queue only the reconstructed
    * messages, and never include credentials or received payloads in assertions.
    */
  private final class Inbox extends WebSocket.Listener:
    private val fragments = new StringBuilder()
    private val pending = new LinkedBlockingQueue[Either[Throwable, String]]()
    override def onText(socket: WebSocket, text: CharSequence, last: Boolean): CompletionStage[?] =
      fragments.append(text.toString)
      if last then
        pending.add(Right(fragments.result()))
        fragments.clear()
      socket.request(1)
      CompletableFuture.completedFuture(())
    override def onError(socket: WebSocket, error: Throwable): Unit =
      pending.add(Left(error))
      ()
    def next: IO[ServerFrame] =
      IO.interruptible(pending.poll(8, TimeUnit.SECONDS)).flatMap { frame =>
        IO.fromOption(Option(frame))(new AssertionError("WebSocket frame timeout"))
          .flatMap(result => IO.fromEither(result))
          .flatMap(raw => IO.fromEither(decode[ServerFrame](raw)))
      }

  final class Page private[BoundaryHttp] (socket: WebSocket, inbox: Inbox):
    def next: IO[ServerFrame] = inbox.next
    def text(raw: String): IO[Unit] = IO.fromCompletableFuture(IO(socket.sendText(raw, true))).void
    def welcome: IO[PageGrant] = inbox.next.flatMap {
      case ServerFrame.Welcome(grant, _, _) => IO.pure(grant)
      case _ => IO.raiseError(new AssertionError("Missing initial Welcome"))
    }
    def roleChanged: IO[PageGrant] = inbox.next.flatMap {
      case ServerFrame.RoleChanged(grant) => IO.pure(grant)
      case _ => roleChanged
    }
    def takeOver: IO[Unit] = text("""{"kind":"TakeOver"}""")

  def resource: Resource[IO, BoundaryHttp] = start(timers = false)
  def live: Resource[IO, BoundaryHttp] = start(timers = true)

  private def start(timers: Boolean): Resource[IO, BoundaryHttp] =
    for
      db <- TestDatabase.fresh
      campus <- CampusFixtures.withDoors
      config = AppConfig(ipv4"127.0.0.1", port"0", origin, db, cookieSecure = false,
        assetRoot = Some(campus), rateUnauthPerMin = 10, mode = DeploymentMode.Development,
        trustProxy = false, serveWeb = false, inviteRequired = false)
      pool <- Database.resource(db)
      tx <- Transactions.resource(pool)
      rt <- Main.runtime(config, tx)
      _ <-
        if timers then
          Main.background(tx, rt.bus)(
            using rt.world, rt.realtime, rt.social, rt.agent, rt.community, rt.art, rt.locks)
        else Resource.pure[IO, Unit](())
      clock <- Resource.eval(Ref.of[IO, Long](0L))
      limiter <- Resource.eval(RateLimiter.create(clock.get, maxKeys = 1000))
      build = (cfg: AppConfig, transactions: Transactions, health: IO[Boolean]) =>
        ApiRouter.httpApp(cfg, transactions, limiter, health)(
          using rt.world, rt.realtime, rt.social, rt.agent, rt.community, rt.art, rt.locks)
      server <- HttpServer.resource(config, build(config, tx, Database.health(pool)))
      client <- Resource.eval(IO.blocking(HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(8)).version(HttpClient.Version.HTTP_1_1).build()))
      builder <- Resource.eval(WebSocketBuilder2[IO])
    yield new BoundaryHttp(config, tx, client, server.address.getPort, clock,
      Main.requireSuccess(tx.live(AdvanceWorldMessage()(using rt.world))).void,
      (cfg, transactions, health) => build(cfg, transactions, health)(builder))

private[services] final class BoundaryHttp private (
    val config: AppConfig, val tx: Transactions, client: HttpClient, port: Int,
    val clock: Ref[IO, Long], val tick: IO[Unit], app: (AppConfig, Transactions, IO[Boolean]) => HttpApp[IO]
):
  // Use actual loopback HTTP as the default. Rate cases freeze the clock explicitly.
  def send(method: String, path: String, fields: Fields = Nil, body: Option[String] = None,
           writeHeader: Boolean = true, advance: Boolean = true): IO[Reply] =
    val recharge = if advance then clock.update(_ + 60000L) else IO.unit
    recharge *> IO.fromCompletableFuture(IO {
      val request = HttpRequest.newBuilder(URI.create(s"http://127.0.0.1:$port$path"))
        .timeout(Duration.ofSeconds(20))
      val payload = body match
        case Some(text) =>
          request.header("Content-Type", "application/json")
          HttpRequest.BodyPublishers.ofString(text)
        case None => HttpRequest.BodyPublishers.noBody()
      if writeHeader && method != "GET" then request.header("X-AHC-CSRF", "1")
      fields.foreach((key, value) => request.header(key, value))
      client.sendAsync(request.method(method, payload).build(), HttpResponse.BodyHandlers.ofString())
    }).adaptError { case e: IOException =>
      new IOException(s"$method ${path.takeWhile(_ != '?')} HTTP transport failure", e)
    }.map(reply => Reply(reply.statusCode(), reply.body(), reply.headers().allValues("Set-Cookie").asScala.toList,
      reply.headers().allValues("Cache-Control").asScala.exists(_.contains("no-store"))))

  def get(path: String, fields: Fields = Nil): IO[Reply] = send("GET", s"/api/v1/$path", fields)
  def post(path: String, fields: Fields = Nil, body: Option[String] = None): IO[Reply] =
    send("POST", s"/api/v1/$path", fields, body)

  // A network client cannot send arbitrary request targets or duplicate Host fields.
  // Use the same application and database directly for those boundary conditions.
  def application(cfg: AppConfig = config, transactions: Transactions = tx,
                  health: IO[Boolean] = IO.pure(true)): HttpApp[IO] = app(cfg, transactions, health)

  def synthetic(application: HttpApp[IO], method: Method, path: String, fields: Fields,
                body: Option[String] = None): IO[Reply] =
    val req = Request[IO](method = method, uri = Uri.unsafeFromString(path))
    val withBody = body.fold(req)(text => req.withEntity(text))
    val headers = fields ++ body.toList.map(_ => "Content-Type" -> "application/json")
    val finalRequest = withBody.withHeaders(Headers(headers.map((k, v) => Header.Raw(CIString(k), v))))
    clock.update(_ + 60000L) *> application.run(finalRequest).flatMap { response =>
      response.bodyText.compile.string.map { text =>
        Reply(response.status.code, text, response.headers.headers.collect {
          case header if header.name == CIString("Set-Cookie") => header.value
        })
      }
    }

  def socket(session: Fields, query: String = ""): Resource[IO, Page] =
    for
      inbox <- Resource.eval(IO(new Inbox))
      socket <- Resource.make(IO.fromCompletableFuture(IO {
        val builder = client.newWebSocketBuilder().connectTimeout(Duration.ofSeconds(8)).header("Origin", origin)
        session.foreach((key, value) => builder.header(key, value))
        builder.buildAsync(URI.create(s"ws://127.0.0.1:$port/ws$query"), inbox)
      }))(socket => IO(socket.abort()))
    yield new Page(socket, inbox)
