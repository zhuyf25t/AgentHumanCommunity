package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type WalkSeq = Long

object WalkSeq:
  private val maxSafe = 9007199254740991L
  def parse(n: Long): Either[String, WalkSeq] =
    Either.cond(n > 0L && n <= maxSafe, n, "Invalid WalkSeq")

  given Ordering[WalkSeq] = Ordering.Long
  given Encoder[WalkSeq] = Encoder.encodeLong.contramap(identity)
  given Decoder[WalkSeq] = JsonConventions.strictLong.emap(parse)
  given Schema[WalkSeq] = JsonConventions.named(
    Schema.schemaForLong.as[WalkSeq].validate(Validator.min(1L))
      .validate(Validator.max(maxSafe)),
    "world", "WalkSeq")
