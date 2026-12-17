package services.profile

import io.circe.Json
import io.circe.syntax.*
import java.util.UUID
import services.identity.objects.{AccountId, Handle}
import services.profile.objects.*
import services.profile.utils.{CardRules, SkinPolicy}
import services.system.objects.{CommandError, ConflictReason, JsonConventions}
import sttp.tapir.{Codec, DecodeResult}

final class CardCodecSpec extends munit.FunSuite:
  private def checked[A](result: Either[String, A]): A = result.fold(fail(_), identity)
  private def decode[A: io.circe.Decoder](raw: String): Either[io.circe.Error, A] =
    JsonConventions.decodeStrict[A](raw)
  private val base = CardRules.defaultFace(checked(Handle.parse("abcdefghijklmnopqrst")))
  private val bio = checked(CardBio.parse("热爱羽毛球"))
  private val about = checked(CardAbout.parse("旧介绍"))
  private val nextAbout = checked(CardAbout.parse("更新后"))
  private val owl = checked(SkinId.parse("agent.owl"))
  private val emptyPatch = CardPatch(None, None, None, None)

  test("默认名片只取前 16 位，文本按 Unicode 码点及去空白后的长度校验") {
    assertEquals(base.displayName.toString, "abcdefghijklmnop")
    assertEquals(base.bio.toString, "")
    assertEquals(base.skinId, SkinId.default)
    assertEquals(base.tags, Nil)
    assertEquals(checked(CardAbout.parse("   旧介绍 ")), about)
    assert(CardAbout.parse("   ").isLeft)
    assert(CardAbout.parse("😀" * 500).isRight)
    assert(CardAbout.parse("😀" * 501).isLeft)
    assert(CardBio.parse("😀" * 141).isLeft)
    assert(CardBio.parse("\u0000").isLeft)
    assert(College.parse("计算机" * 7).isLeft)
    assert(InterestTag.parse("😀" * 13).isLeft)
    assertEquals(CampusIdentity.values.length, 5)
    (None :: CampusIdentity.values.toList.map(Some(_))).foreach { role =>
      val face = base.copy(campusIdentity = role, college = Some(checked(College.parse("法学院"))))
      assertEquals(decode[CardFace](face.asJson.noSpaces), Right(face))
    }
  }

  test("四类长介绍修改都能往返，显式 null、额外属性、无改动和重复标签均拒绝") {
    val patches = List(
      emptyPatch.copy(about = Some(FieldChange(None, Some(about)))),
      emptyPatch.copy(about = Some(FieldChange(Some(about), None))),
      emptyPatch.copy(about = Some(FieldChange(Some(about), Some(nextAbout)))),
      emptyPatch.copy(bio = Some(FieldChange(base.bio, bio)))
    )
    patches.foreach { patch =>
      val json = patch.asJson
      assert(!json.noSpaces.contains("null"))
      assertEquals(decode[CardPatch](json.noSpaces), Right(patch))
      assertEquals(decode[CardPatch](JsonConventions.jsonPrinter.print(json)), Right(patch))
    }
    assertEquals(patches(1).asJson.noSpaces, """{"about":{"before":"旧介绍"}}""")
    val invalid = List(
      "{}", """{"about":{}}""", """{"bio":{"before":"a","after":"a"}}""",
      """{"about":{"before":"a","after":null}}""", """{"bio":null}""",
      """{"tags":{"before":["a"," a "],"after":[]}}""",
      """{"tags":{"before":[],"after":["a","a"]}}""",
      """{"skinId":{"before":"default","after":"agent.owl"}}""",
      """{"bio":{"before":"","after":"b","grant":true}}""",
      """{"bio":{"before":"","after":"a","after":"b"}}"""
    )
    invalid.foreach(v => assert(decode[CardPatch](v).isLeft, v))
    assert(decode[ChangeSkinRequest](
      """{"expected":"default","skinId":"agent.owl","accountId":"me"}""").isLeft)
    assert(decode[CardFace](base.asJson.deepMerge(Json.obj("college" -> Json.Null)).noSpaces).isLeft)
  }

  test("局部合并保留换装和未涉及的字段，任何过期项拒绝整份修改") {
    val current = base.copy(about = Some(about), skinId = owl, campusIdentity = Some(CampusIdentity.Staff))
    val patch = emptyPatch.copy(
      bio = Some(FieldChange(base.bio, bio)), about = Some(FieldChange(Some(about), None)))
    assertEquals(CardRules.merge(current, patch), Right(current.copy(bio = bio, about = None)))
    assertEquals(CardRules.merge(current.copy(about = Some(nextAbout)), patch),
      Left(CommandError.Conflict(ConflictReason.CardChanged)))
    assert(CardRules.merge(current, emptyPatch).isLeft)
    assert(CardRules.merge(current, patch.copy(bio = Some(FieldChange(bio, bio)))).isLeft)
    val eight = (1 to 8).toList.map(i => checked(InterestTag.parse(i.toString)))
    assert(InterestTag.validList(eight))
    assert(!InterestTag.validList(eight :+ checked(InterestTag.parse("9"))))
    assert(InterestTag.validList(List("a", "A").map(s => checked(InterestTag.parse(s)))))
  }

  test("下架和缺失编号只可沿用，仍为受限款时必须持有授权") {
    val wearing = base.copy(skinId = owl)
    val renamed = wearing.copy(bio = bio)
    def catalog(access: SkinAccess) = SkinCatalog(List(
      SkinDefinition(Skin(SkinId.default, "日常", "校园"), SkinAccess.Public),
      SkinDefinition(Skin(owl, "夜航鸮", "Agent"), access)))
    val licensed = Set(owl)
    val restricted = catalog(SkinAccess.Restricted)
    assert(SkinPolicy.validateForSave(wearing, renamed, restricted, Set.empty).isLeft)
    assertEquals(SkinPolicy.validateForSave(wearing, renamed, restricted, licensed), Right(renamed))
    val retired = catalog(SkinAccess.Retired)
    List(retired, SkinCatalog(retired.entries.take(1))).foreach { c =>
      assertEquals(SkinPolicy.validateForSave(wearing, renamed, c, Set.empty), Right(renamed))
      assertEquals(SkinPolicy.validateForSave(wearing, base, c, Set.empty), Right(base))
      assert(SkinPolicy.validateForSave(base, wearing, c, licensed).isLeft)
      assert(SkinPolicy.validateSkin(owl, c, licensed).isLeft)
      assertEquals(SkinPolicy.validateSkin(SkinId.default, c, Set.empty), Right(SkinId.default))
    }
  }

  test("搜索词往返保留原始大小写，在小写扩展前计算码点") {
    val codec = summon[Codec.PlainCodec[DirectorySearchTerm]]
    List("LIN", "李", "%", "_", "😀" * 20, "İ" * 20).foreach { s =>
      val expected = checked(DirectorySearchTerm.parse(s))
      assertEquals(codec.decode(s"  $s "), DecodeResult.Value(expected))
      assertEquals(codec.encode(expected), s)
      assertEquals(codec.decode(codec.encode(expected)), DecodeResult.Value(expected))
    }
    assert(DirectorySearchTerm.parse("   ").isLeft)
    assert(DirectorySearchTerm.parse("İ" * 21).isLeft)
    assert(DirectorySearchTerm.parse("😀" * 21).isLeft)
  }

  test("目录限 20 条且有序，游标必须指向满页末尾") {
    val cards = (1 to 21).toList.map { i =>
      val id = Json.fromString(new UUID(0L, i.toLong).toString).as[AccountId].fold(e => fail(e.getMessage), identity)
      PlayerCard(id, checked(Handle.parse(f"test$i%02d")), base)
    }
    for count <- List(0, 19, 20) do
      val last = DirectoryPage(cards.take(count), None)
      assertEquals(decode[DirectoryPage](last.asJson.noSpaces), Right(last))
      assert(!last.asJson.hcursor.downField("next").succeeded)
    val full = DirectoryPage(cards.take(20), Some(cards(19).handle))
    assertEquals(DirectoryPage.checked(full), Right(full))
    assert(DirectoryPage.checked(full.copy(cards = cards)).isLeft)
    assert(DirectoryPage.checked(full.copy(next = Some(cards(18).handle))).isLeft)
    assert(DirectoryPage.checked(full.copy(cards = cards.drop(2))).isLeft)
    assert(DirectoryPage.checked(DirectoryPage(cards.take(3).reverse, None)).isLeft)
    val duplicateId = cards(1).copy(accountId = cards.head.accountId)
    assert(DirectoryPage.checked(DirectoryPage(List(cards.head, duplicateId), None)).isLeft)
  }
