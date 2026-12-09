package ahc.services.agent.objects

import ahc.services.profile.objects.CardFace
import ahc.shared.SharedTypes.Timestamp
import io.circe.Codec
import sttp.tapir.Schema

import java.util.UUID

/** M6.2：Agent 不能直接改名片，只能提交「名片修改建议」，由主人在网页一键同意或拒绝。 */
final case class CardProposalRequest(card: CardFace, note: String) derives Codec.AsObject, Schema
final case class CardProposal(id: UUID, card: CardFace, note: String, createdAt: Timestamp) derives Codec.AsObject, Schema
final case class CardProposalDecision(id: UUID, accept: Boolean) derives Codec.AsObject, Schema

object CardProposal:
  val noteLimit = 200
  /** 每个账号 24 小时内最多提 1 次建议（不论主人是否已处理）。 */
  val perDay = 1
