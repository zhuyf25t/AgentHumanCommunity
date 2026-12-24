package services.agent.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class ChoiceIndex private (value: Int):
  require(ChoiceIndex.valid(value), "Invalid ChoiceIndex")
  override def toString: String = value.toString

object ChoiceIndex:
  private def valid(raw: Int): Boolean = raw >= 0 && raw < 4

  def parse(raw: Int): Either[String, ChoiceIndex] =
    Either.cond(valid(raw), ChoiceIndex(raw), "Invalid choice")

  def fits(index: ChoiceIndex, ask: OwnerAsk): Boolean = index.value < ask.options.size

  given Encoder[ChoiceIndex] = Encoder.encodeInt.contramap(_.value)
  given Decoder[ChoiceIndex] = JsonConventions.strictInt.emap(parse)
  given Schema[ChoiceIndex] = JsonConventions.named(
    Schema.schemaForInt.validate(Validator.min(0)).validate(Validator.max(3))
      .map[ChoiceIndex](n => parse(n).toOption)(_.value), "agent", "ChoiceIndex")
