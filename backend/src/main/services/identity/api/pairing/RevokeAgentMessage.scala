package services.identity.api

import cats.effect.IO
import services.identity.objects.{Actor, ActorKind}
import services.identity.tables.AgentLinkTable
import services.identity.utils.AccountAccess
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, ForbiddenReason}

/** Owner-only, idempotent revocation. A separate pending code remains redeemable. */
final case class RevokeAgentMessage(actor: Actor)
    extends NoRequestMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    actor.via match
      case ActorKind.Agent => IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
      case ActorKind.Human =>
        val id = actor.account.id
        AccountAccess.lockActive(connection, id).flatMap {
          case false => IO.pure(Left(CommandError.Unauthenticated))
          case true => AgentLinkTable.revokeAgent(connection, id).as(Right(()))
        }
