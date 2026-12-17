package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

final case class OwnerAsk(
  id: AskId,
  question: String,
  options: List[String],
  askedAt: Timestamp,
  expiresAt: Timestamp
)

object OwnerAsk:
  private[agent] val pendingLimit = 5

  private[agent] def checked(v: OwnerAsk): Either[String, OwnerAsk] =
    val ask: AgentAction.Ask = AgentAction.Ask(v.question, v.options)
    AgentAction.checkAsk(ask).left.map(_ => "Invalid question or options")
      .flatMap(_ => Either.cond(v.askedAt.isBefore(v.expiresAt),
        v, "Invalid question lifetime"))

  given Encoder[OwnerAsk] =
    JsonConventions.checkedEncoder(deriveEncoder[OwnerAsk], checked)
  given Decoder[OwnerAsk] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[OwnerAsk]).emap(checked)
  given Schema[OwnerAsk] =
    Schema.derived[OwnerAsk]
      .modify(_.question)(_ => AgentAction.questionSchema)
      .modify(_.options)(_ => AgentAction.optionsSchema)
