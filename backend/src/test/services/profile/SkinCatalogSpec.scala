package services.profile

import cats.effect.{IO, Resource}
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.nio.file.{Files, Path}
import javax.imageio.ImageIO
import services.profile.objects.{SkinAccess, SkinId}
import services.profile.utils.SkinCatalogLoader
import services.system.objects.CommandError

final class SkinCatalogSpec extends munit.CatsEffectSuite:
  private val valid =
    """{
      | "size":16, "defaultSkin":"default", "directions":["S","E","N","W"], "steps":[0,1,2],
      | "series":[
      |   {"id":"campus","name":" 校园 ","skins":[
      |     {"id":"default","name":" 日常 ","row":1,"access":"public"}]},
      |   {"id":"agent","name":"小队","skins":[
      |     {"id":"agent.owl","name":"夜航鸮","row":0,"access":"restricted"}]}
      | ]
      |}""".stripMargin

  private def png(width: Int, height: Int): Array[Byte] =
    val output = new ByteArrayOutputStream()
    ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB), "png", output)
    output.toByteArray

  private def temporary: Resource[IO, Path] =
    Resource.make(IO.blocking(Files.createTempDirectory("profile-atlas")))(root =>
      IO.blocking {
        Files.deleteIfExists(root.resolve("characters.json"))
        Files.deleteIfExists(root.resolve("characters.png"))
        Files.deleteIfExists(root)
      }.void)

  test("菜单保留清单顺序，图集行可以按另一顺序排列") {
    temporary.use { root =>
      for
        _ <- IO.blocking {
          Files.writeString(root.resolve("characters.json"), valid)
          Files.write(root.resolve("characters.png"), png(192, 32))
        }
        result <- SkinCatalogLoader.load(root)
      yield
        val entries = result.fold(e => fail(e.toString), identity).entries
        assertEquals(entries.map(_.skin.id.toString), List("default", "agent.owl"))
        assertEquals(entries.head.skin.id, SkinId.default)
        assertEquals(entries.head.skin.name, "日常")
        assertEquals(entries.head.skin.series, "校园")
        assertEquals(entries.map(_.access), List(SkinAccess.Public, SkinAccess.Restricted))
    }
  }

  test("坏 PNG、错误尺寸、重复键和无效索引都映射到固定错误") {
    temporary.use { root =>
      IO.blocking {
        val file = root.resolve("characters.png")
        val index = root.resolve("characters.json")
        val atlas = png(192, 32)
        Files.writeString(index, valid)
        Files.write(file, atlas.dropRight(1))
        assert(SkinCatalogLoader.readPng(file).isLeft)
        val damaged = atlas.clone()
        damaged(38) = (damaged(38) ^ 1).toByte
        assert(!SkinCatalogLoader.checkPng(damaged))
        assert(!SkinCatalogLoader.checkPng(png(191, 32)))
        assert(!SkinCatalogLoader.checkPng(atlas ++ Array(0.toByte)))
        val wrongHeight = new BufferedImage(192, 16, BufferedImage.TYPE_INT_ARGB)
        val image = new BufferedImage(192, 32, BufferedImage.TYPE_INT_ARGB)
        def verify(): Either[String, Unit] = for
          json <- SkinCatalogLoader.readIndex(index)
          rows <- SkinCatalogLoader.decodeIndex(json)
          _ <- SkinCatalogLoader.verify(rows, image)
        yield ()
        assert(verify().isRight)
        val rows = SkinCatalogLoader.readIndex(index).flatMap(SkinCatalogLoader.decodeIndex)
        assert(rows.flatMap(SkinCatalogLoader.verify(_, wrongHeight)).isLeft)
        val malformed = List(
          valid.replace(""""row":1""", """"row":0"""),
          valid.replace(""""row":1""", """"row":2"""),
          valid.replace(""""row":1""", """"row":"1""""),
          valid.replace(""""row":1""", """"row":1,"row":1"""),
          valid.replace(""""row":1""", """"row":1,"other":true"""),
          valid.replace(""""size":16""", """"size":16,"size":16"""),
          valid.replace(""""size":16""", """"size":"16""""),
          valid.replace(""""access":"public"""", """"access":"restricted""""),
          valid.replace("agent.owl", "default"),
          valid.replace("agent.owl", "../agent"),
          valid.replace(""""id":"agent"""", """"id":"campus""""),
          valid.replace(" 校园 ", " "),
          valid.replace("夜航鸮", " "),
          valid.replace(""""N","W"""", """"W","N""""),
          valid.replace("[0,1,2]", "[1,2,0]"),
          valid.replace(""""access":"restricted"""", """"type":"restricted"""")
        )
        malformed.zipWithIndex.foreach { (raw, number) =>
          Files.writeString(index, raw)
          assert(verify().isLeft, s"Invalid data accepted at index $number")
        }
      } *> SkinCatalogLoader.load(root).map(result =>
        assertEquals(result, Left(CommandError.Invalid("characters", "Invalid skin pack"))))
    }
  }
