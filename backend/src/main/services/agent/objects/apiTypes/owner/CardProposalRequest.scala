package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.profile.objects.{CardPatch}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CardProposalRequest(patch: CardPatch, note: String)

object CardProposalRequest:
  private val min = 1
  private val max = 200
  private[agent] def parseNote(raw: String): Either[String, String] =
    val s = raw.trim
    val length = s.codePointCount(0, s.length)
    Either.cond(JsonConventions.validText(raw) &&
      length >= min && length <= max, s, "Invalid note length")

  private[agent] def noteSchema: Schema[String] =
    JsonConventions.textBounds(Schema.schemaForString, min, max)

  given Encoder[CardProposalRequest] = deriveEncoder[CardProposalRequest]
  given Decoder[CardProposalRequest] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[CardProposalRequest]).emap { request =>
      parseNote(request.note).map(s => request.copy(note = s))
    }
  given Schema[CardProposalRequest] =
    Schema.derived[CardProposalRequest].modify(_.note)(_ => noteSchema)
