package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import java.util.UUID
import services.agent.objects.{CardProposal, CardProposalId, CardProposalRequest}
import services.agent.tables.CardProposalTable
import services.identity.objects.Actor
import services.identity.tables.AccountTable
import services.profile.api.ValidateCardMessage
import services.profile.objects.CardPatch
import services.profile.tables.PlayerCardTable
import services.system.api.{APIMessage, ArtRuntime, Connection}
import services.system.objects.{CommandError, ConflictReason, Timestamp}

/** 配对 Agent 或本人可提交局部建议。锁内复核原值，已审批的建议仍计入最近 24 小时。 */
final case class ProposeCardMessage(actor: Actor, patch: CardPatch, note: String)
    (using art: ArtRuntime)
    extends APIMessage[Either[CommandError, CardProposal]]:
  override def plan(connection: Connection): IO[Either[CommandError, CardProposal]] =
    val account = actor.account.id
    (for
      _ <- EitherT(art.pinCards(connection))
      text <- EitherT.fromEither[IO](CardProposalRequest.parseNote(note)
        .left.map(reason => CommandError.Invalid("note", reason): CommandError))
      locked <- EitherT.liftF(AccountTable.lock(connection, account))
      _ <- EitherT.cond[IO](locked, (), CommandError.NotFound("account"): CommandError)
      current <- EitherT.fromOptionF(PlayerCardTable.cardOf(connection, account),
        CommandError.NotFound("account"): CommandError)
      _ <- EitherT(ValidateCardMessage(current.face, patch).plan(connection))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      count <- EitherT.liftF(CardProposalTable.countSince(connection, account, now.plusSeconds(-86400)))
      _ <- EitherT.cond[IO](count == 0, (),
        CommandError.Conflict(ConflictReason.ProposalDailyLimit): CommandError)
      id <- EitherT.liftF(IO(CardProposalId.fromGenerated(UUID.randomUUID())))
      proposal = CardProposal(id, patch, text, now)
      _ <- EitherT.liftF(CardProposalTable.insert(connection, account, proposal))
    yield proposal).value
