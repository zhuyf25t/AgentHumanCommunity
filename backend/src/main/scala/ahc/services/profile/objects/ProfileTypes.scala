package ahc.services.profile.objects

import ahc.shared.JsonConventions
import io.circe.Codec
import sttp.tapir.Schema

/** profile 模块的 opaque 类型（README §7.3）。 */
object ProfileTypes: // [FROZEN]

  opaque type DisplayName = String // 1–16 字
  object DisplayName:
    def parse(raw: String): Either[String, DisplayName] =
      val trimmed = raw.trim
      Either.cond(trimmed.nonEmpty && trimmed.codePointCount(0, trimmed.length) <= 16, trimmed, "显示名须为 1–16 字")
    extension (name: DisplayName) def value: String = name
    given Codec[DisplayName]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[DisplayName] = Schema.schemaForString

  opaque type CardBio = String // ≤ 140 字，可为空
  object CardBio:
    def parse(raw: String): Either[String, CardBio] =
      val trimmed = raw.trim
      Either.cond(trimmed.codePointCount(0, trimmed.length) <= 140, trimmed, "简介不能超过 140 字")
    extension (bio: CardBio) def value: String = bio
    given Codec[CardBio]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[CardBio] = Schema.schemaForString

  opaque type InterestTag = String // 1–12 字；一张名片最多 8 个（由 CardFace 的规则检查）
  object InterestTag:
    def parse(raw: String): Either[String, InterestTag] =
      val trimmed = raw.trim
      Either.cond(trimmed.nonEmpty && trimmed.codePointCount(0, trimmed.length) <= 12, trimmed, "标签须为 1–12 字")
    extension (tag: InterestTag) def value: String = tag
    given Codec[InterestTag]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[InterestTag] = Schema.schemaForString
