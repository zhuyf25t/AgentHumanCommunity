package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class WalkSeq private (value: Long):
  require(WalkSeq.valid(value), "Invalid WalkSeq")
  override def toString: String = value.toString

object WalkSeq:
  private val maxSafe = JsonConventions.maxSafeInteger
  private def valid(n: Long): Boolean = n > 0L && n <= maxSafe

  def parse(n: Long): Either[String, WalkSeq] =
    Either.cond(valid(n), WalkSeq(n), "Invalid WalkSeq")

  given Ordering[WalkSeq] = Ordering.by(_.value)
  given Encoder[WalkSeq] = Encoder.encodeLong.contramap(_.value)
  given Decoder[WalkSeq] = JsonConventions.strictLong.emap(parse)
  given Schema[WalkSeq] = JsonConventions.named(
    Schema.schemaForLong.validate(Validator.min(1L))
      .validate(Validator.max(maxSafe))
      .map[WalkSeq](n => parse(n).toOption)(_.value),
    "world", "WalkSeq")
