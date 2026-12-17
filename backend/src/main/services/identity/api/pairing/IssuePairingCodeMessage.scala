package services.identity.api

import cats.effect.IO
import services.identity.objects.{Actor, ActorKind, PairingCodeIssued}
import services.identity.tables.PairingCodeTable
import services.identity.utils.{AccountAccess, CredentialSecrets}
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, ForbiddenReason}

/** Replace the pending code without revoking the current Agent. */
final case class IssuePairingCodeMessage(actor: Actor)
    extends NoRequestMessage[Either[CommandError, PairingCodeIssued]]:
  override def plan(connection: Connection): IO[Either[CommandError, PairingCodeIssued]] =
    actor.via match
      case ActorKind.Agent => IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
      case ActorKind.Human =>
        val id = actor.account.id
        AccountAccess.lockActive(connection, id).flatMap {
          case false => IO.pure(Left(CommandError.Unauthenticated))
          case true =>
            for
              code <- CredentialSecrets.newPairingCode()
              _ <- PairingCodeTable.clearPrevious(connection, id, code)
              expiry <- PairingCodeTable.issue(connection, id, code)
            yield Right(PairingCodeIssued(code, expiry))
        }
