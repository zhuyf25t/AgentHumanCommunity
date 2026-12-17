package services.agent.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import java.util.{UUID}
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type CardProposalId = UUID

object CardProposalId:
  private[agent] def fromGenerated(raw: UUID): CardProposalId = raw
  private def parse(raw: String): Either[String, CardProposalId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .toRight("Invalid CardProposalId")

  given Encoder[CardProposalId] = Encoder.encodeUUID.contramap(id => id)
  given Decoder[CardProposalId] = Decoder.decodeString.emap(parse)
  given Schema[CardProposalId] =
    JsonConventions.named(Schema.schemaForUUID.as[CardProposalId], "agent", "CardProposalId")

  private[services] given Meta[CardProposalId] =
    doobie.postgres.implicits.UuidType
      .timap[CardProposalId](raw => raw)(id => id)
