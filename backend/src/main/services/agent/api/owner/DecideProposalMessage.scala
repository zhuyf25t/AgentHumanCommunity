package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.functor.*
import services.agent.objects.{CardProposal, CardProposalId}
import services.agent.tables.CardProposalTable
import services.identity.objects.{Actor, ActorKind}
import services.identity.tables.AccountTable
import services.profile.api.{PutCardMessage, ValidateCardMessage}
import services.profile.objects.FieldChange
import services.profile.tables.PlayerCardTable
import services.system.api.{APIMessage, ArtRuntime, Connection}
import services.system.objects.{CommandError, ForbiddenReason, Timestamp}

/** 批准时在同一连接中合并补丁、写卡和登记决定。拒绝不查资源或改动名片。 */
final case class DecideProposalMessage(actor: Actor, id: CardProposalId, accept: Boolean)
  (using art: ArtRuntime)
  extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val account = actor.account.id
    val missing: CommandError = CommandError.NotFound("proposal")
    (for
      _ <- EitherT.cond[IO](actor.via == ActorKind.Human, (),
        CommandError.Forbidden(ForbiddenReason.HumanOnly): CommandError)
      _ <- if accept then EitherT.liftF[IO, CommandError, Unit](art.pin(connection).void)
           else EitherT.rightT[IO, CommandError](())
      locked <- EitherT.liftF(AccountTable.lock(connection, account))
      _ <- EitherT.cond[IO](locked, (), missing)
      proposal <- EitherT.fromOptionF(CardProposalTable.lockPending(connection, account, id), missing)
      _ <- if accept then applyPatch(connection, proposal)
           else EitherT.rightT[IO, CommandError](())
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      changed <- EitherT.liftF(CardProposalTable.decide(connection, account, id, accept, now))
      _ <- EitherT.cond[IO](changed, (), missing)
    yield ()).value

  private def applyPatch(
      connection: Connection, proposal: CardProposal
  ): EitherT[IO, CommandError, Unit] =
    for
      current <- EitherT.fromOptionF(PlayerCardTable.cardOf(connection, actor.account.id),
        CommandError.NotFound("account"): CommandError)
      merged <- EitherT(ValidateCardMessage(current.face, proposal.patch).plan(connection))
      _ <- EitherT(PutCardMessage(actor, FieldChange(current.face, merged)).plan(connection))
    yield ()
