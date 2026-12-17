package services.identity.objects

import io.circe.{Decoder, Encoder}
import java.util.Locale
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class Email private (value: String):
  require(Email.canonical(value), "Invalid Email")
  override def toString: String = "Email([已隐藏])"

object Email:
  private val limit = 254
  private val pattern = "^[^@]+@[^@.]+([.][^@.]+)+$"
  private def normalize(s: String): String = s.trim.toLowerCase(Locale.ROOT)
  private def canonical(s: String): Boolean =
    s != null && JsonConventions.validText(s) && s.length <= limit &&
      s == normalize(s) && !s.exists(_.isWhitespace) && s.matches(pattern)

  def parse(raw: String): Either[String, Email] =
    val s = normalize(raw)
    Either.cond(JsonConventions.validText(raw) && canonical(s),
      new Email(s), "Invalid email")

  given Encoder[Email] = Encoder.encodeString.contramap(_.value)
  given Decoder[Email] = Decoder.decodeString.emap(parse)
  given Schema[Email] =
    JsonConventions.utf16Bounds(
      JsonConventions.named(
        Schema.schemaForString.validate(Validator.pattern(pattern))
          .map[Email](s => parse(s).toOption)(_.value),
        "identity", "Email"),
      5, limit)
