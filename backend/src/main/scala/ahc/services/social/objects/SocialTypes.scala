package ahc.services.social.objects

import ahc.shared.JsonConventions
import io.circe.Codec
import sttp.tapir.{CodecFormat, Schema}

import java.util.UUID

/** social 模块的 opaque 类型（README §7.5）。 */
object SocialTypes: // [FROZEN]

  opaque type CircleId = UUID
  object CircleId:
    def apply(value: UUID): CircleId = value
    extension (id: CircleId) def value: UUID = id
    given Codec[CircleId]  = JsonConventions.uuidCodec(apply, _.value)
    given Schema[CircleId] = Schema.schemaForUUID
    given sttp.tapir.Codec[String, CircleId, CodecFormat.TextPlain] = sttp.tapir.Codec.uuid

  opaque type GroupId = UUID
  object GroupId:
    def apply(value: UUID): GroupId = value
    extension (id: GroupId) def value: UUID = id
    given Codec[GroupId]  = JsonConventions.uuidCodec(apply, _.value)
    given Schema[GroupId] = Schema.schemaForUUID
    given sttp.tapir.Codec[String, GroupId, CodecFormat.TextPlain] = sttp.tapir.Codec.uuid

  /** 圈名与群名（1–24 字）。群由圈结成、名称语义相同，故共用一个类型。 */
  opaque type ChannelName = String
  object ChannelName:
    def parse(raw: String): Either[String, ChannelName] =
      val trimmed = raw.trim
      Either.cond(trimmed.nonEmpty && trimmed.codePointCount(0, trimmed.length) <= 24, trimmed, "名称须为 1–24 字")
    extension (name: ChannelName) def value: String = name
    given Codec[ChannelName]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[ChannelName] = Schema.schemaForString
