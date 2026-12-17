package services.identity.objects

import io.circe.{Decoder, Encoder}
import java.util.Locale
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class PairingCode private (value: String):
  require(PairingCode.canonical(value), "Invalid PairingCode")
  override def toString: String = "PairingCode([已隐藏])"

object PairingCode:
  private val pattern = "^[A-Z2-9]{8}$"
  private def canonical(s: String): Boolean =
    s != null && s.matches(pattern)

  def parse(raw: String): Either[String, PairingCode] =
    val s = raw.trim.toUpperCase(Locale.ROOT)
    Either.cond(JsonConventions.validText(raw) && canonical(s), new PairingCode(s), "Invalid pairing code")

  given Encoder[PairingCode] = Encoder.encodeString.contramap(_.value)
  given Decoder[PairingCode] = Decoder.decodeString.emap(parse)
  given Schema[PairingCode] =
    JsonConventions.named(
      Schema.schemaForString.validate(Validator.pattern(pattern))
        .map[PairingCode](s => parse(s).toOption)(_.value),
      "identity", "PairingCode")
