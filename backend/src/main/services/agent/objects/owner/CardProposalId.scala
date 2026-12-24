package services.agent.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import java.util.UUID
import scala.util.Try
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class CardProposalId private (value: UUID):
  require(value != null, "Invalid CardProposalId")
  override def toString: String = value.toString

object CardProposalId:
  private[agent] def fromGenerated(raw: UUID): CardProposalId = CardProposalId(raw)
  private def parse(raw: String): Either[String, CardProposalId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .map(CardProposalId(_)).toRight("Invalid CardProposalId")

  given Encoder[CardProposalId] = Encoder.encodeUUID.contramap(_.value)
  given Decoder[CardProposalId] = Decoder.decodeString.emap(parse)
  given Schema[CardProposalId] =
    JsonConventions.named(Schema.schemaForUUID.as[CardProposalId], "agent", "CardProposalId")

  private[services] given Meta[CardProposalId] =
    doobie.postgres.implicits.UuidType
      .timap[CardProposalId](CardProposalId(_))(_.value)
