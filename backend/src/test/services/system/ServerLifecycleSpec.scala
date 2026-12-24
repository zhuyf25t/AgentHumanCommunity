package services.system

import cats.effect.{IO, Resource}
import com.comcast.ip4s.*
import io.circe.parser.decode
import java.net.URI
import java.net.http.{HttpClient, HttpRequest, HttpResponse}
import java.time.Duration
import java.util.UUID
import org.http4s.server.Server
import scala.concurrent.duration.*
import services.identity.objects.Actor
import services.system.objects.{AppConfig, ArtIndex, DeploymentMode}
import services.system.utils.{LocalChannel, LocalCommand}
import services.world.CampusFixtures
import services.world.objects.ZoneId

final class ServerLifecycleSpec extends munit.CatsEffectSuite:
  override val munitIOTimeout: FiniteDuration = 3.minutes

  private def request(
    client: HttpClient, server: Server, path: String, cookie: Option[String] = None,
    post: Option[String] = None
  ): IO[HttpResponse[String]] =
    IO.blocking {
      val url = URI.create(s"http://127.0.0.1:${server.address.getPort}$path")
      val builder = HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(15))
      cookie.foreach(value => builder.header("Cookie", value))
      post.foreach { json =>
        builder.header("X-AHC-CSRF", "1").header("Content-Type", "application/json")
          .header("Origin", "http://localhost:5173").POST(HttpRequest.BodyPublishers.ofString(json))
      }
      client.send(builder.build(), HttpResponse.BodyHandlers.ofString())
    }

  private def check(client: HttpClient, server: Server): IO[ArtIndex] =
    for
      health <- request(client, server, "/api/v1/health")
      _ = assertEquals(health.statusCode(), 200)
      _ = assertEquals(health.body(), """{"ok":true}""")
      current <- request(client, server, "/assets/current.json")
      _ = assertEquals(current.statusCode(), 200)
      index <- IO.fromEither(decode[ArtIndex](current.body()))
      hidden <- request(client, server, "/assets/active.json")
      _ = assertEquals(hidden.statusCode(), 404)
    yield index

  test("真实 HTTP 启动、注册与同库重启保留会话和已验证的发行号") {
    val resources = for
      db <- TestDatabase.fresh
      root <- CampusFixtures.packaged
      client <- Resource.fromAutoCloseable(IO.blocking(HttpClient.newBuilder()
        .version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(5)).build()))
      config = AppConfig(ipv4"127.0.0.1", port"0", "http://localhost:5173", db, cookieSecure = false,
        assetRoot = Some(root), rateUnauthPerMin = 10, mode = DeploymentMode.Development, trustProxy = false,
        serveWeb = false)
    yield (client, root, Main.server(config))

    resources.use { (client, root, server) =>
      server.use { running =>
        for
          index <- check(client, running)
          result <- LocalChannel.submit(root, LocalCommand.ReloadArtByAdmin)
          _ = assertEquals(result, Right(s"release=${index.release} pending=false"))
          zone <- IO.fromEither(ZoneId.parse("auditorium").left.map(new IllegalArgumentException(_)))
          closed <- LocalChannel.submit(root, LocalCommand.CloseZoneByAdmin(zone))
          _ = assertEquals(closed, Right("Closed"))
          duplicate <- LocalChannel.submit(root, LocalCommand.CloseZoneByAdmin(zone))
          _ = assertEquals(duplicate, Right("Closed"))
          secret <- IO(UUID.randomUUID().toString)
          body = s"""{"email":"restart@example.test","handle":"restart","password":"$secret"}"""
          issued <- request(client, running, "/api/v1/identity/register", post = Some(body))
          _ = assertEquals(issued.statusCode(), 200)
          actor <- IO.fromEither(decode[Actor](issued.body()))
          cookie = issued.headers().firstValue("Set-Cookie").orElse("").takeWhile(_ != ';')
          _ = assert(cookie.startsWith("ahc_session="))
        yield (cookie, actor.account.id, index.release, zone)
      }.flatMap { (cookie, expectedId, release, zone) =>
        server.use { restarted =>
          for
            index <- check(client, restarted)
            _ = assertEquals(index.release, release)
            opened <- LocalChannel.submit(root, LocalCommand.OpenZoneByAdmin(zone))
            _ = assertEquals(opened, Right("Open"))
            response <- request(client, restarted, "/api/v1/identity/me", cookie = Some(cookie))
            _ = assertEquals(response.statusCode(), 200)
            actor <- IO.fromEither(decode[Actor](response.body()))
            _ = assertEquals(actor.account.id, expectedId)
          yield ()
        }
      }
    }
  }
