package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class AgentSettings(
  circles: CircleRate,
  greets: GreetRate,
  replies: ReplyScope,
  lightReader: Boolean,
  autoAccept: AutoAccept,
  reports: ReportPolicy
)

object AgentSettings:
  val recommended: AgentSettings = AgentSettings(
    CircleRate.recommended, GreetRate.recommended,
    ReplyScope.FriendsAndCircles,
    true,
    AutoAccept.Never, ReportPolicy.EachSession
  )

  given Encoder[AgentSettings] = deriveEncoder[AgentSettings]
  given Decoder[AgentSettings] = JsonConventions.closedRecord(ConfiguredDecoder.derived[AgentSettings])
  given Schema[AgentSettings] = Schema.derived[AgentSettings]
