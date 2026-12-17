package services.agent.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type GreetRate = Int

object GreetRate:
  private val max = 30
  val recommended: GreetRate = 5
  def parse(n: Int): Either[String, GreetRate] =
    Either.cond(n >= 0 && n <= max, n, "Invalid GreetRate")

  extension (rate: GreetRate) def toInt: Int = rate
  def permits(limit: GreetRate, used: Int): Boolean =
    used >= 0 && used < limit

  given Encoder[GreetRate] = Encoder.encodeInt.contramap(identity)
  given Decoder[GreetRate] = JsonConventions.strictInt.emap(parse)
  given Schema[GreetRate] = JsonConventions.named(
    Schema.schemaForInt.as[GreetRate].validate(Validator.min(0))
      .validate(Validator.max(max)), "agent", "GreetRate")
