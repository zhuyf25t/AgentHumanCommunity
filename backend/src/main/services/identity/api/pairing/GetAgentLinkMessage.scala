package services.identity.api

import cats.effect.IO
import services.identity.objects.{Actor, ActorKind, AgentLink}
import services.identity.tables.AgentLinkTable
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, ForbiddenReason}

/** Show only the owner's pairing status and time. */
final case class GetAgentLinkMessage(actor: Actor)
    extends NoRequestMessage[Either[CommandError, AgentLink]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentLink]] =
    actor.via match
      case ActorKind.Agent => IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
      case ActorKind.Human =>
        AgentLinkTable.pairedAt(connection, actor.account.id)
          .map(date => Right(date.fold[AgentLink](AgentLink.Unpaired)(AgentLink.Paired(_))))
