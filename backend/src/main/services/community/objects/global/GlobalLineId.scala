package services.community.objects

import io.circe.{Decoder, Encoder}
import java.util.UUID
import scala.util.Try
import services.system.objects.JsonConventions
import sttp.tapir.{Codec, Schema}

/** 一条公屏消息的标识。翻页和举报共同使用，顺序由窗口维护。 */
final case class GlobalLineId(value: UUID)

object GlobalLineId:
  private def parse(raw: String): Either[String, GlobalLineId] =
    Try(UUID.fromString(raw)).toOption.filter(_.toString.equalsIgnoreCase(raw))
      .map(GlobalLineId(_)).toRight("Invalid GlobalLineId")

  given Encoder[GlobalLineId] = Encoder.encodeUUID.contramap(_.value)
  given Decoder[GlobalLineId] = Decoder.decodeString.emap(parse)
  given Schema[GlobalLineId] =
    JsonConventions.named(Schema.schemaForUUID.as[GlobalLineId], "community", "GlobalLineId")
  given Codec.PlainCodec[GlobalLineId] =
    Codec.string.mapEither(parse)(_.value.toString).schema(summon[Schema[GlobalLineId]])
