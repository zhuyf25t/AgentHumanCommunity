package services.system.utils

import io.circe.Decoder
import io.circe.derivation.ConfiguredDecoder
import java.awt.Polygon
import java.awt.geom.{Area, Line2D}
import java.io.{BufferedInputStream, DataInputStream}
import java.nio.file.{Files, LinkOption, Path}
import java.util.zip.CRC32
import javax.imageio.ImageIO
import scala.util.Using
import services.system.objects.JsonConventions
import services.world.objects.{Campus, ZoneId}

/** Validate the projected image files against the authoritative campus. */
private[system] object ArtImages:
  private final case class Point(x: Int, y: Int)
  private final case class Region(zoneId: ZoneId, polygon: Vector[Point])
  private final case class Atlas(width: Int, height: Int, regions: List[Region])
  private given Decoder[Int] = JsonConventions.strictInt
  private given Decoder[Point] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Point])
  private given Decoder[Region] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Region])
  private given Decoder[Atlas] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Atlas])

  private def area(region: Region, atlas: Atlas): Area =
    val points = region.polygon
    val n = points.size
    require(n >= 3 && points.distinct.size == n, "Degenerate region")
    val polygon = new Polygon()
    for i <- points.indices do
      val p = points(i)
      val q = points((i + 1) % n)
      val r = points((i + 2) % n)
      require(p.x >= 0 && p.x < atlas.width && p.y >= 0 && p.y < atlas.height,
        "Region outside atlas")
      require(Line2D.ptSegDistSq(p.x, p.y, q.x, q.y, r.x, r.y) > 0 &&
        Line2D.ptSegDistSq(q.x, q.y, r.x, r.y, p.x, p.y) > 0, "Region doubles back")
      for j <- (i + 2) until n if i != 0 || j != n - 1 do
        val a = points(j)
        val b = points((j + 1) % n)
        require(!Line2D.linesIntersect(p.x, p.y, q.x, q.y, a.x, a.y, b.x, b.y),
          "Self-intersecting region")
      polygon.addPoint(p.x, p.y)
    val result = new Area(polygon)
    require(!result.isEmpty, "Region has no area")
    result

  // ImageIO decodes pixels but can ignore bad chunk checksums or a missing trailer.
  private def png(file: Path, width: Int, height: Int, opaque: Boolean = false): Unit =
    require(width > 0 && height > 0 && width <= 16384 && height <= 16384 &&
      width.toLong * height <= 16L * 1024 * 1024,
      s"Invalid image dimensions for $file")
    Using.resource(new DataInputStream(new BufferedInputStream(
        Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)))) { in =>
      require(in.readLong() == 0x89504e470d0a1a0aL, "Invalid PNG")
      var first = true
      var end = false
      val buf = new Array[Byte](65536)
      while !end do
        val length = in.readInt()
        require(length >= 0, "Invalid PNG chunk length")
        in.readFully(buf, 0, 4)
        val tag = new String(buf, 0, 4, java.nio.charset.StandardCharsets.US_ASCII)
        val crc = new CRC32()
        crc.update(buf, 0, 4)
        if first then require(tag == "IHDR" && length == 13, "Missing PNG header")
        else require(tag != "IHDR", "Duplicate PNG header")
        var left = length
        while left > 0 do
          val count = left.min(buf.length)
          in.readFully(buf, 0, count)
          crc.update(buf, 0, count)
          left -= count
        if first then
          val dimensions = java.nio.ByteBuffer.wrap(buf)
          require(dimensions.getInt == width && dimensions.getInt == height &&
            buf(8) == 8 && buf(9) == 6 && buf(10) == 0 && buf(11) == 0 && buf(12) == 0,
            s"Expected non-interlaced RGBA8 ${width}x$height: $file")
          first = false
        require(in.readInt() == crc.getValue.toInt, "Corrupt PNG chunk")
        end = tag == "IEND"
        if end then require(length == 0 && in.read() == -1, "Invalid PNG trailer")
    }
    val image = Option(ImageIO.read(file.toFile))
      .getOrElse(throw new IllegalArgumentException(s"Unreadable PNG: $file"))
    try
      require(image.getWidth == width && image.getHeight == height, "Unexpected image dimensions")
      if opaque then
        val alpha = image.getAlphaRaster
        val row = new Array[Int](width)
        for y <- 0 until height do
          alpha.getSamples(0, y, width, 1, 0, row)
          require(row.forall(_ == 255), "Transparent ground")
    finally image.flush()

  private[system] def validate(root: Path, campus: Campus): Unit =
    val atlas = ArtFiles.read[Atlas](root.resolve("atlas/regions.json"))
    val zones = atlas.regions.map(_.zoneId)
    require(zones.distinct.size == zones.size && zones.toSet == campus.zones.map(_.id).toSet,
      "Atlas and campus zones do not match")
    png(root.resolve("atlas/campus.png"), atlas.width, atlas.height)
    val claimed = new Area()
    atlas.regions.foreach { region =>
      val current = area(region, atlas)
      val intersection = new Area(current)
      intersection.intersect(claimed)
      require(intersection.isEmpty, "Overlapping atlas zones")
      claimed.add(current)
    }
    campus.scenes.foreach { (scene, loaded) =>
      val dir = root.resolve(s"scenes/$scene")
      val width = Math.multiplyExact(loaded.grid.width, loaded.tileSizePx)
      val height = Math.multiplyExact(loaded.grid.height, loaded.tileSizePx)
      png(dir.resolve("ground.png"), width, height, opaque = true)
      png(dir.resolve("foreground.png"), width, height)
    }
