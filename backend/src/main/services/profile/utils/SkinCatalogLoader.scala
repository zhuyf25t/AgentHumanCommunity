package services.profile.utils

import cats.effect.IO
import cats.syntax.all.*
import io.circe.{Json, JsonObject}
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, LinkOption, Path}
import java.util.zip.CRC32
import javax.imageio.ImageIO
import javax.imageio.stream.MemoryCacheImageInputStream
import scala.util.{Try, Using}
import services.profile.objects.*
import services.system.objects.{CommandError, JsonConventions}

private[profile] object SkinCatalogLoader:
  private[profile] def load(root: Path): IO[Either[CommandError, SkinCatalog]] =
    val error: CommandError = CommandError.Invalid("characters", "Invalid skin pack")
    IO.blocking {
      val result = for
        _ <- Either.cond(Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS),
          (), "Invalid characters directory")
        json <- readIndex(root.resolve("characters.json"))
        rows <- decodeIndex(json)
        image <- readPng(root.resolve("characters.png"))
        catalog <- verify(rows, image)
      yield catalog
      result.left.map { reason =>
        report(root, reason)
        error
      }
    }.handleErrorWith { ex =>
      IO.blocking(report(root, ex.getClass.getSimpleName)).as(Left(error))
    }

  private[profile] def report(root: Path, reason: String): Unit =
    System.getLogger("profile.skins").log(System.Logger.Level.WARNING,
      "Invalid skin pack " + root.getFileName + " · " + reason)

  private val indexLimit = 1024 * 1024
  private val pngLimit = 16 * 1024 * 1024
  private val pixelLimit = 16L * 1024 * 1024

  private[profile] def bytes(path: Path, cap: Int): Either[String, Array[Byte]] =
    if !Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) || Files.size(path) > cap then
      Left("Missing or oversize asset")
    else Using(Files.newInputStream(path))(_.readNBytes(cap + 1)).toEither
      .left.map(_ => "Cannot read asset")
      .flatMap(data => Either.cond(data.length <= cap, data, "Oversize asset"))

  private[profile] def readIndex(path: Path): Either[String, Json] =
    for
      data <- bytes(path, indexLimit)
      text <- Try(StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data)).toString)
        .toEither.left.map(_ => "Invalid UTF-8 index")
      json <- JsonConventions.decodeStrict[Json](text).left.map(_ => "Invalid JSON index")
    yield json

  // ImageIO may accept data truncated after the last scanline. Check every chunk
  // and the terminal IEND ourselves, before allocating storage for decoded pixels.
  private[profile] def checkPng(data: Array[Byte]): Boolean =
    val buf = ByteBuffer.wrap(data)
    val crc = new CRC32
    def chunks(): Boolean =
      while buf.remaining >= 12 do
        val length = buf.getInt()
        if length < 0 || length > buf.remaining - 8 then return false
        val offset = buf.position()
        val kind = buf.getInt()
        if offset == 12 then
          if kind != 0x49484452 || length != 13 then return false
          val width = buf.getInt(offset + 4)
          val height = buf.getInt(offset + 8)
          if width != 192 || height <= 0 || height.toLong * width > pixelLimit then return false
        crc.reset()
        crc.update(data, offset, 4 + length)
        buf.position(offset + length + 4)
        if crc.getValue.toInt != buf.getInt() then return false
        if kind == 0x49454e44 then return length == 0 && !buf.hasRemaining
      false
    data.length >= 8 && buf.getLong() == 0x89504e470d0a1a0aL && chunks()

  private[profile] def readPng(path: Path): Either[String, BufferedImage] =
    for
      data <- bytes(path, pngLimit)
      _ <- Either.cond(checkPng(data), (), "Invalid PNG data")
      image <- Try {
        val input = new MemoryCacheImageInputStream(new ByteArrayInputStream(data))
        val reader = ImageIO.getImageReadersByFormatName("png").next()
        try
          reader.setInput(input, true, true)
          reader.read(0)
        finally
          reader.dispose()
          input.close()
      }.toEither.left.map(_ => "Cannot decode PNG")
    yield image

  private[profile] def decodeIndex(json: Json): Either[String, List[(SkinDefinition, Int)]] =
    def record(value: Json, keys: String*): Either[String, JsonObject] =
      value.asObject.filter(_.keys.toSet == keys.toSet).toRight("Invalid index fields")
    def text(obj: JsonObject, key: String): Either[String, String] =
      obj(key).flatMap(_.asString).filter(JsonConventions.validText).toRight("Invalid " + key)
    def label(obj: JsonObject, key: String): Either[String, String] =
      text(obj, key).map(_.strip).filterOrElse(_.nonEmpty, "Empty " + key)
    def number(value: Json): Either[String, Int] =
      value.asNumber.flatMap(_.toInt).toRight("Expected integer")
    def array(obj: JsonObject, key: String): Either[String, List[Json]] =
      obj(key).flatMap(_.asArray).filter(_.nonEmpty).map(_.toList).toRight("Invalid " + key)
    def item(value: Json, series: String): Either[String, (SkinDefinition, Int)] =
      for
        obj <- record(value, "id", "name", "row", "access")
        id <- text(obj, "id").flatMap(SkinId.parse)
        name <- label(obj, "name")
        row <- obj("row").toRight("Missing row").flatMap(number)
        access <- text(obj, "access").flatMap(SkinAccess.fromString)
      yield (SkinDefinition(Skin(id, name, series), access), row)
    def group(value: Json): Either[String, (String, List[(SkinDefinition, Int)])] =
      for
        obj <- record(value, "id", "name", "skins")
        id <- label(obj, "id")
        name <- label(obj, "name")
        items <- array(obj, "skins")
        entries <- items.traverse(item(_, name))
      yield (id, entries)
    for
      obj <- record(json, "size", "defaultSkin", "directions", "steps", "series")
      size <- obj("size").toRight("Missing size").flatMap(number)
      _ <- Either.cond(size == 16, (), "Invalid tile size")
      defaultId <- text(obj, "defaultSkin").flatMap(SkinId.parse)
      _ <- Either.cond(defaultId == SkinId.default, (), "Invalid defaultSkin")
      directions <- array(obj, "directions")
      _ <- Either.cond(directions == List("S", "E", "N", "W").map(Json.fromString),
        (), "Invalid directions")
      steps <- array(obj, "steps").flatMap(_.traverse(number))
      _ <- Either.cond(steps == List(0, 1, 2), (), "Invalid steps")
      groups <- array(obj, "series").flatMap(_.traverse(group))
      _ <- Either.cond(groups.distinctBy(_._1).size == groups.size, (), "Duplicate series")
    yield groups.flatMap(_._2)

  private[profile] def verify(
    rows: List[(SkinDefinition, Int)], image: BufferedImage
  ): Either[String, SkinCatalog] =
    val entries = rows.map(_._1)
    val ids = entries.map(_.skin.id)
    val defaults = entries.filter(_.skin.id == SkinId.default)
    for
      _ <- Either.cond(ids.distinct == ids, (), "Duplicate SkinId")
      _ <- Either.cond(defaults.map(_.access) == List(SkinAccess.Public),
        (), "Invalid default skin")
      _ <- Either.cond(rows.map(_._2).sorted == entries.indices.toList,
        (), "Invalid atlas rows")
      _ <- Either.cond(image.getWidth == 16 * 4 * 3 &&
        image.getHeight.toLong == 16L * entries.length,
        (), "Atlas dimensions do not match")
    yield SkinCatalog(entries)
