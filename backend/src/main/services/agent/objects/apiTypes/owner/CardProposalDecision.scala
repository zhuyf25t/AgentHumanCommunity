package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CardProposalDecision(id: CardProposalId, accept: Boolean)

object CardProposalDecision:
  given Encoder[CardProposalDecision] = deriveEncoder[CardProposalDecision]
  given Decoder[CardProposalDecision] = JsonConventions.closedRecord(ConfiguredDecoder.derived[CardProposalDecision])
  given Schema[CardProposalDecision] = Schema.derived[CardProposalDecision]
