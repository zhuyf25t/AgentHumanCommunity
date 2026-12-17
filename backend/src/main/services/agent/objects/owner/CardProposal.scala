package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.profile.objects.{CardPatch}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

final case class CardProposal(
  id: CardProposalId,
  patch: CardPatch,
  note: String,
  createdAt: Timestamp
)

object CardProposal:
  private[agent] def checked(v: CardProposal): Either[String, CardProposal] =
    CardProposalRequest.parseNote(v.note).flatMap { text =>
      Either.cond(text == v.note, v, "Non-canonical proposal note")
    }

  given Encoder[CardProposal] =
    JsonConventions.checkedEncoder(deriveEncoder[CardProposal], checked)
  given Decoder[CardProposal] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[CardProposal]).emap(checked)
  given Schema[CardProposal] =
    Schema.derived[CardProposal].modify(_.note)(_ => CardProposalRequest.noteSchema)
