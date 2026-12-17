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
  budget: TokenBudget,
  injection: InjectionPolicy,
  lightReader: Boolean,
  autoAccept: AutoAccept,
  reports: ReportPolicy
)

object AgentSettings:
  val recommended: AgentSettings = AgentSettings(
    CircleRate.recommended, GreetRate.recommended,
    ReplyScope.FriendsAndCircles, TokenBudget.Standard,
    InjectionPolicy.PauseAndAsk, true,
    AutoAccept.FriendsOnly, ReportPolicy.EachSession
  )

  given Encoder[AgentSettings] = deriveEncoder[AgentSettings]
  given Decoder[AgentSettings] = JsonConventions.closedRecord(ConfiguredDecoder.derived[AgentSettings])
  given Schema[AgentSettings] = Schema.derived[AgentSettings]
