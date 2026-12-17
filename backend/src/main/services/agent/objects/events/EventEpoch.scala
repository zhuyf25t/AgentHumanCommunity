package services.agent.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Codec, Schema, Validator}

opaque type EventEpoch = String
object EventEpoch:
  private val pattern = "^[0-9a-f]{32}$"
  def parse(s: String): Either[String, EventEpoch] =
    Either.cond(s.matches(pattern), s, "Invalid EventEpoch")
  given Encoder[EventEpoch] = Encoder.encodeString.contramap(identity)
  given Decoder[EventEpoch] = Decoder.decodeString.emap(parse)
  given Schema[EventEpoch] = JsonConventions.named(
    Schema.schemaForString.as[EventEpoch].validate(Validator.pattern(pattern)),
    "agent", "EventEpoch")
  given Codec.PlainCodec[EventEpoch] =
    Codec.string.mapEither(parse)(s => s).schema(summon[Schema[EventEpoch]])
