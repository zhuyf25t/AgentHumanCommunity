package services.identity.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

final case class AgentToken private (value: String):
  override def toString: String = "AgentToken([已隐藏])"

object AgentToken:
  def fromBearer(raw: String): AgentToken = new AgentToken(raw)

  given Encoder[AgentToken] = Encoder.encodeString.contramap(_.value)
  given Decoder[AgentToken] = Decoder.decodeString.map(fromBearer)
  given Schema[AgentToken] = Schema.schemaForString.as[AgentToken]
