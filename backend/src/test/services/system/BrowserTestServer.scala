package services.system

import cats.effect.{IO, IOApp}
import com.comcast.ip4s.*
import java.nio.file.{Files, LinkOption, Path}
import java.util.UUID
import scala.concurrent.duration.*
import services.system.objects.{AppConfig, DbConfig, DeploymentMode}
import services.world.CampusFixtures

object BrowserTestServer extends IOApp.Simple:
  private def local(db: DbConfig, assetRoot: Path, port: Port, web: Port): AppConfig =
    AppConfig(ipv4"127.0.0.1", port, s"http://localhost:${web.value}", db,
      cookieSecure = false, assetRoot = Some(assetRoot), rateUnauthPerMin = 120,
      mode = DeploymentMode.Development, trustProxy = false, serveWeb = false, inviteRequired = false)

  private def localPort(variable: String, host: String, default: Port): IO[Port] =
    IO(sys.env.get(variable)).flatMap {
      case None => IO.pure(default)
      case Some(url) =>
        val raw = url.stripPrefix(s"http://$host:")
        IO.fromOption(raw.toIntOption.flatMap(Port.fromInt).filter { port =>
          port.value > 0 && url == s"http://$host:${port.value}"
        })(new IllegalArgumentException(s"Invalid local test address in $variable"))
    }

  override def run: IO[Unit] =
    // Each managed browser run owns one pair of signals in the test build directory.
    // On Windows killing the sbt process tree can orphan detached postgres.exe children.
    val runId = sys.env.get("AHC_E2E_RUN_ID").map(raw => UUID.fromString(raw).toString)
    def signal(id: String, state: String): Path = Path.of("target", s"browser-$id.$state")
    def waitForStop(id: String): IO[Unit] =
      IO.blocking(Files.isRegularFile(signal(id, "stop"), LinkOption.NOFOLLOW_LINKS)).flatMap {
        case true  => IO.unit
        case false => IO.sleep(200.millis) *> IO.defer(waitForStop(id))
      }
    val isolated = for
      port <- cats.effect.Resource.eval(localPort("AHC_E2E_BACKEND_URL", "127.0.0.1", port"8080"))
      web <- cats.effect.Resource.eval(localPort("AHC_E2E_BASE_URL", "localhost", port"5173"))
      db <- TestDatabase.fresh
      root <- CampusFixtures.packaged
      server <- Main.server(local(db, root, port, web), enableCommands = false)
    yield server
    isolated.use { server =>
      IO.println(s"BrowserTestServer ready at http://127.0.0.1:${server.address.getPort}") *>
        runId.fold(IO.never[Unit])(waitForStop)
    } *> runId.fold(IO.unit)(id => IO.blocking(Files.createFile(signal(id, "closed"))).void)
