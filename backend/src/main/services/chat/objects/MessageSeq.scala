package services.chat.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Codec, Schema, Validator}

final case class MessageSeq private (value: Long):
  require(MessageSeq.valid(value), "Invalid MessageSeq")
  override def toString: String = value.toString

object MessageSeq:
  private val maxSafe = JsonConventions.maxSafeInteger
  private def valid(value: Long): Boolean = value >= 0L && value <= maxSafe

  val zero: MessageSeq = MessageSeq(0L)
  def parse(value: Long): Either[String, MessageSeq] =
    Either.cond(valid(value), MessageSeq(value), "Invalid MessageSeq")

  def next(seq: MessageSeq): Either[String, MessageSeq] =
    Either.cond(seq.value < maxSafe, MessageSeq(seq.value + 1L), "Sequence overflow")

  given Ordering[MessageSeq] = Ordering.by(_.value)

  given Encoder[MessageSeq] = Encoder.encodeLong.contramap(_.value)
  given Decoder[MessageSeq] = JsonConventions.strictLong.emap(parse)

  private def schema(min: Long): Schema[MessageSeq] =
    JsonConventions.named(
      Schema.schemaForLong.validate(Validator.min(min)).validate(Validator.max(maxSafe))
        .map[MessageSeq](n => parse(n).toOption)(_.value),
      "chat", "MessageSeq")

  given Schema[MessageSeq] = schema(0L)
  given Codec.PlainCodec[MessageSeq] =
    Codec.long.mapEither(parse)(_.value).schema(summon[Schema[MessageSeq]])

  private[services] val postedDecoder: Decoder[MessageSeq] =
    JsonConventions.safeLong(1L).emap(parse)
  private[services] val postedSchema: Schema[MessageSeq] = schema(1L).copy(name = None)

  private[services] given Meta[MessageSeq] =
    Meta.LongMeta.tiemap[MessageSeq](parse)(_.value)
