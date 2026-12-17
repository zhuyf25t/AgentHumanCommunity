package services.chat.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Codec, Schema, Validator}

opaque type MessageSeq = Long

object MessageSeq:
  val zero: MessageSeq = 0L
  private val maxSafe = JsonConventions.maxSafeInteger
  def parse(value: Long): Either[String, MessageSeq] =
    Either.cond(value >= 0L && value <= maxSafe, value, "Invalid MessageSeq")
  def next(seq: MessageSeq): Either[String, MessageSeq] =
    Either.cond(seq < maxSafe, seq + 1L, "Sequence overflow")
  given Ordering[MessageSeq] = Ordering.Long
  given Codec.PlainCodec[MessageSeq] =
    Codec.long.mapEither(parse)(s => s)
      .schema(summon[Schema[MessageSeq]])

  given Encoder[MessageSeq] = Encoder.encodeLong.contramap(identity)
  given Decoder[MessageSeq] = JsonConventions.strictLong.emap(parse)
  given Schema[MessageSeq] =
    JsonConventions.named(Schema.schemaForLong.as[MessageSeq].validate(Validator.min(0L))
      .validate(Validator.max(maxSafe)), "chat", "MessageSeq")
  private[services] val postedDecoder: Decoder[MessageSeq] =
    JsonConventions.safeLong(1L).emap(parse)
  private[services] val postedSchema: Schema[MessageSeq] =
    JsonConventions.named(Schema.schemaForLong.as[MessageSeq].validate(Validator.min(1L))
      .validate(Validator.max(maxSafe)), "chat", "MessageSeq").copy(name = None)
  private[services] given Meta[MessageSeq] =
    Meta.LongMeta.tiemap[MessageSeq](parse)(identity)
