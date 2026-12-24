package services.agent.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class GreetRate private (value: Int):
  require(GreetRate.valid(value), "Invalid GreetRate")
  override def toString: String = value.toString
  def toInt: Int = value

object GreetRate:
  private val max = 30
  private def valid(n: Int): Boolean = n >= 0 && n <= max

  val recommended: GreetRate = GreetRate(5)
  def parse(n: Int): Either[String, GreetRate] =
    Either.cond(valid(n), GreetRate(n), "Invalid GreetRate")

  def permits(limit: GreetRate, used: Int): Boolean =
    used >= 0 && used < limit.value

  given Encoder[GreetRate] = Encoder.encodeInt.contramap(_.value)
  given Decoder[GreetRate] = JsonConventions.strictInt.emap(parse)
  given Schema[GreetRate] = JsonConventions.named(
    Schema.schemaForInt.validate(Validator.min(0))
      .validate(Validator.max(max))
      .map[GreetRate](n => parse(n).toOption)(_.value), "agent", "GreetRate")
