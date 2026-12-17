package services.identity.objects

import io.circe.{Decoder, Encoder}
import java.util.Locale
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class InviteCode private (value: String):
  require(InviteCode.canonical(value), "Invalid InviteCode")
  override def toString: String = "InviteCode([已隐藏])"

object InviteCode:
  private val pattern = "^[A-Z0-9]{6,16}$"
  private def canonical(s: String): Boolean =
    s != null && s.matches(pattern)

  def parse(raw: String): Either[String, InviteCode] =
    val s = raw.filterNot(c => c.isWhitespace || c == '-')
      .toUpperCase(Locale.ROOT)
    Either.cond(JsonConventions.validText(raw) && canonical(s), new InviteCode(s), "Invalid invite")

  given Encoder[InviteCode] = Encoder.encodeString.contramap(_.value)
  given Decoder[InviteCode] = Decoder.decodeString.emap(parse)
  given Schema[InviteCode] =
    Schema.schemaForString.validate(Validator.pattern(pattern))
      .map[InviteCode](s => parse(s).toOption)(_.value)
      .name(Schema.SName("InviteCode"))
