package services.system.utils

import cats.effect.IO
import cats.syntax.all.*
import fs2.Stream
import java.net.URLDecoder
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.{Files, LinkOption, Path}
import org.http4s.{Header, HttpRoutes, Method, Request, Response, Status}
import org.typelevel.ci.CIString
import services.system.api.ArtRuntime
import services.system.objects.{AppConfig, ArtIndex, ReleaseId}
import services.world.objects.SceneId

private[system] object AssetHttp:
  private val pages = Set("/", "/home", "/people", "/me/card", "/me/agent",
    "/login", "/register", "/welcome", "/privacy", "/terms")
  private val skillFiles = Set("SKILL.md", "ahc.mjs", "ahc-mcp.mjs", "tools.json", "version.json")
  private val immutable = "public, max-age=31536000, immutable"
  private val noStore = "no-store"

  private def header(name: String, value: String): Header.Raw = Header.Raw(CIString(name), value)
  private def error(status: Status): Response[IO] =
    Response[IO](status).putHeaders(header("Cache-Control", noStore))

  private def readOnly(request: Request[IO]): Boolean =
    request.method == Method.GET || request.method == Method.HEAD

  private def contentType(name: String): String =
    name.split("\\.").lastOption match
      case Some("html") => "text/html; charset=utf-8"
      case Some("css") => "text/css; charset=utf-8"
      case Some("js" | "mjs") => "text/javascript; charset=utf-8"
      case Some("json" | "tmj") => "application/json; charset=utf-8"
      case Some("md") => "text/markdown; charset=utf-8"
      case Some("png") => "image/png"
      case Some("jpg" | "jpeg") => "image/jpeg"
      case Some("svg") => "image/svg+xml"
      case Some("webp") => "image/webp"
      case Some("woff2") => "font/woff2"
      case Some("woff") => "font/woff"
      case _ => "application/octet-stream"

  private def success(
    request: Request[IO], name: String, length: Option[Long], cache: String
  )(bytes: => Stream[IO, Byte]): Response[IO] =
    val response = Response[IO](Status.Ok)
      .withBodyStream(if request.method == Method.HEAD then Stream.empty else bytes)
      .putHeaders(header("Cache-Control", cache), header("Content-Type", contentType(name)),
        header("X-Content-Type-Options", "nosniff"))
    length.fold(response)(n => response.putHeaders(header("Content-Length", n.toString)))

  /** The input is the encoded URI path. Each segment is decoded once and validated before use. */
  private def segments(request: Request[IO]): Option[List[String]] =
    val path = request.uri.path.renderString
    if path == "/" then Some(Nil)
    else if !path.startsWith("/") then None
    else
      path.drop(1).split("/", -1).toList.traverse { part =>
        scala.util.Try(URLDecoder.decode(part.replace("+", "%2B"), UTF_8)).toOption
          .filter(value => value.matches("[a-zA-Z0-9._-]+") && value != "." && value != "..")
      }

  private[system] def assets(using config: AppConfig, art: ArtRuntime): HttpRoutes[IO] =
    HttpRoutes.of[IO] {
      case request if readOnly(request) && request.uri.path.renderString.startsWith("/assets/") =>
        segments(request) match
          case Some("assets" :: "current.json" :: Nil) =>
            art.read.map { active =>
              val bytes = summon[io.circe.Encoder[ArtIndex]].apply(active.publicIndex).noSpaces.getBytes(UTF_8)
              success(request, "current.json", Some(bytes.length.toLong), noStore)(Stream.emits(bytes))
            }
          case Some("assets" :: id :: path) =>
            ReleaseId.parse(id) match
              case Right(release) => publicAsset(art, release, path, request)
              case Left(_) => IO.pure(error(Status.NotFound))
          case _ => IO.pure(error(Status.NotFound))
    }

  private def publicAsset(
    art: ArtRuntime, release: ReleaseId, path: List[String], request: Request[IO]
  ): IO[Response[IO]] =
    val relative = "public/" + path.mkString("/")
    if !ArtFiles.approved(relative) then IO.pure(error(Status.NotFound))
    else art.read.flatMap { snapshot =>
      if release != snapshot.release then IO.pure(error(Status.Gone))
      else if path.headOption.contains("scenes") &&
          !path.lift(1).flatMap(raw => SceneId.parse(raw).toOption).exists(snapshot.campus.scenes.contains)
      then IO.pure(error(Status.NotFound))
      else
        // Transfer the lease to the body. HEAD, missing files and failed/canceled opens release it here.
        IO.uncancelable { poll =>
          poll(art.files(release).allocated).flatMap {
            case (None, releaseFile) => releaseFile.as(error(Status.Gone))
            case (Some(directory), releaseFile) =>
              poll(readFile(directory, directory.resolve(relative), request))
                .onCancel(releaseFile).onError(_ => releaseFile).flatMap { response =>
                  if request.method == Method.HEAD || response.status != Status.Ok then
                    releaseFile.as(response)
                  else IO.pure(response.withBodyStream(response.body.onFinalize(releaseFile)))
                }
          }
        }
    }

  private[system] def readFile(
    directory: Path, approved: Path, request: Request[IO]
  ): IO[Response[IO]] =
    IO.blocking {
      val relative = directory.relativize(approved).toString.replace('\\', '/')
      if !readOnly(request) || !relative.startsWith("public/") ||
          !ArtFiles.approved(relative) || !ArtFiles.regular(directory, approved) then
        error(Status.NotFound)
      else
        success(request, relative, Some(Files.size(approved)), immutable) {
          fs2.io.readInputStream(IO.blocking(Files.newInputStream(approved, LinkOption.NOFOLLOW_LINKS)),
            chunkSize = 65536, closeAfterUse = true)
        }
    }.handleError(_ => error(Status.NotFound))

  private[system] val bundled: HttpRoutes[IO] = HttpRoutes.of[IO] {
    case request if readOnly(request) =>
      val file = segments(request).flatMap {
        case "static" :: parts if parts.nonEmpty => Some("/lan/web/static/" + parts.mkString("/"))
        case "skill" :: name :: Nil if skillFiles(name) => Some("/lan/skill/" + name)
        case route if pages("/" + route.mkString("/")) => Some("/lan/web/index.html")
        case _ => None
      }
      IO.blocking {
        file.flatMap(name => Option(AssetHttp.getClass.getResource(name)).map(url => name -> url)) match
          case None => error(Status.NotFound)
          case Some((name, url)) =>
            success(request, name, None, noStore) {
              fs2.io.readInputStream(IO.blocking(url.openStream()), chunkSize = 65536, closeAfterUse = true)
            }
      }
  }
