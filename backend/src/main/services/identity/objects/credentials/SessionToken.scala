package services.identity.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

final case class SessionToken private (private[identity] val value: String):
  override def toString: String = "SessionToken([已隐藏])"

object SessionToken:
  def fromCookie(raw: String): SessionToken = new SessionToken(raw)

  private[services] def forCookie(token: SessionToken): String = token.value

  given Encoder[SessionToken] = Encoder.encodeString.contramap(_ => "")
  given Decoder[SessionToken] = Decoder.decodeString.map(fromCookie)
  given Schema[SessionToken] = Schema.schemaForString.as[SessionToken]
