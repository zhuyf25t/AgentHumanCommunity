package ahc.services.profile.objects

import ahc.services.identity.objects.IdentityTypes.Handle
import ahc.services.profile.objects.ProfileTypes.InterestTag
import ahc.shared.CommandError
import munit.FunSuite

class CardRulesSpec extends FunSuite:
  private def default(handle: String): CardFace =
    CardRules.defaultFace(Handle.parse(handle).toOption.get)
  private def tag(value: String): InterestTag = InterestTag.parse(value).toOption.get

  test("P2 default face takes at most 16 handle characters and starts with an empty bio and tags") {
    val face = default("abcdefghijklmnopqrst")
    assertEquals(face.displayName.value, "abcdefghijklmnop")
    assertEquals(default("abc").displayName.value, "abc")
    assertEquals(face.sprite, Sprite.Scholar)
    assertEquals(face.bio.value, "")
    assertEquals(face.tags, List.empty[InterestTag])
  }

  test("P4 validation accepts eight distinct case-sensitive tags without reordering") {
    val face = default("abc").copy(tags = List("A", "a", "b", "c", "d", "e", "f", "g").map(tag))
    assertEquals(CardRules.validate(face), Right(face))
  }

  test("P4 validation rejects nine tags and rejects duplicates with a tags error") {
    val tooMany = (1 to 9).map(n => tag(n.toString)).toList
    List(tooMany, List(tag("music"), tag("music"))).foreach { tags =>
      CardRules.validate(default("abc").copy(tags = tags)) match
        case Left(CommandError.Invalid("tags", reason)) => assert(reason.nonEmpty)
        case result => fail(s"Expected Invalid(tags), got $result")
    }
  }
