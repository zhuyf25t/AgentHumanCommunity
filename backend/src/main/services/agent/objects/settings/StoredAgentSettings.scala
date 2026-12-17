package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

final case class StoredAgentSettings(
  settings: AgentSettings,
  updatedAt: Timestamp
)

object StoredAgentSettings:
  given Encoder[StoredAgentSettings] = deriveEncoder[StoredAgentSettings]
  given Decoder[StoredAgentSettings] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[StoredAgentSettings])
  given Schema[StoredAgentSettings] = Schema.derived[StoredAgentSettings]
