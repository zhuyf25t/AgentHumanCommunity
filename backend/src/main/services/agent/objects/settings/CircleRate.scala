package services.agent.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class CircleRate private (value: Int):
  require(CircleRate.valid(value), "Invalid CircleRate")
  override def toString: String = value.toString
  def toInt: Int = value

object CircleRate:
  private val max = 10
  private def valid(n: Int): Boolean = n >= 0 && n <= max

  val recommended: CircleRate = CircleRate(2)
  def parse(n: Int): Either[String, CircleRate] =
    Either.cond(valid(n), CircleRate(n), "Invalid CircleRate")

  def permits(limit: CircleRate, used: Int): Boolean =
    used >= 0 && used < limit.value

  given Encoder[CircleRate] = Encoder.encodeInt.contramap(_.value)
  given Decoder[CircleRate] = JsonConventions.strictInt.emap(parse)
  given Schema[CircleRate] = JsonConventions.named(
    Schema.schemaForInt.validate(Validator.min(0))
      .validate(Validator.max(max))
      .map[CircleRate](n => parse(n).toOption)(_.value), "agent", "CircleRate")
