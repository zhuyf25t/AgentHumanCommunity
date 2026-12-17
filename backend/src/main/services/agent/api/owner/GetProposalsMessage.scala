package services.agent.api

import cats.effect.IO
import services.agent.objects.CardProposal
import services.agent.tables.CardProposalTable
import services.identity.objects.{Actor, ActorKind}
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, ForbiddenReason}

/** 仅由本人读取当前账号的未决建议。 */
final case class GetProposalsMessage(actor: Actor)
  extends NoRequestMessage[Either[CommandError, List[CardProposal]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[CardProposal]]] =
    actor.via match
      case ActorKind.Human =>
        CardProposalTable.pending(connection, actor.account.id).map(items => Right(items))
      case ActorKind.Agent =>
        IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
