package ahc.services.agent.objects

import ahc.shared.JsonConventions
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.Timestamp
import io.circe.Codec
import sttp.tapir.Schema
import java.util.UUID

opaque type AskId = UUID
object AskId:
  def apply(id: UUID): AskId = id
  extension (id: AskId) def value: UUID = id
  given Codec[AskId] = JsonConventions.uuidCodec(apply, _.value)
  given Schema[AskId] = Schema.schemaForUUID

final case class OwnerAsk(id: AskId, question: String, options: List[String], askedAt: Timestamp, expiresAt: Timestamp)
    derives Codec.AsObject, Schema
final case class AskAnswerRequest(ask: AskId, choice: Int) derives Codec.AsObject, Schema
