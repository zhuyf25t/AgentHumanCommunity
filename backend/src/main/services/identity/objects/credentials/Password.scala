package services.identity.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class Password private (value: String):
  require(Password.valid(value), "Invalid Password")
  override def toString: String = "Password([已隐藏])"

object Password:
  private val min = 8
  private val max = 128
  private def valid(s: String): Boolean =
    s != null && s.length >= min && s.length <= max

  def parse(raw: String): Either[String, Password] =
    Either.cond(valid(raw), new Password(raw), "Invalid password length")

  given Encoder[Password] = Encoder.encodeString.contramap(_ => "")
  given Decoder[Password] = Decoder.decodeString.emap(parse)
  given Schema[Password] =
    JsonConventions.utf16Bounds(
      JsonConventions.named(
        Schema.schemaForString.as[Password].format("password"), "identity", "Password"),
      min, max)
