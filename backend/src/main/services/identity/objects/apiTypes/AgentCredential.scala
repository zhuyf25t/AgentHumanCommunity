package services.identity.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class AgentCredential(token: AgentToken):
  override def toString: String = "AgentCredential([已隐藏])"

object AgentCredential:
  given Encoder[AgentCredential] = deriveEncoder[AgentCredential]
  given Decoder[AgentCredential] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[AgentCredential])
  given Schema[AgentCredential] = Schema.derived[AgentCredential]
