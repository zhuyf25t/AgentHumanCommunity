package services.agent.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type CircleRate = Int

object CircleRate:
  private val max = 10
  val recommended: CircleRate = 2
  def parse(n: Int): Either[String, CircleRate] =
    Either.cond(n >= 0 && n <= max, n, "Invalid CircleRate")

  extension (rate: CircleRate) def toInt: Int = rate
  def permits(limit: CircleRate, used: Int): Boolean =
    used >= 0 && used < limit

  given Encoder[CircleRate] = Encoder.encodeInt.contramap(identity)
  given Decoder[CircleRate] = JsonConventions.strictInt.emap(parse)
  given Schema[CircleRate] = JsonConventions.named(
    Schema.schemaForInt.as[CircleRate].validate(Validator.min(0))
      .validate(Validator.max(max)), "agent", "CircleRate")
