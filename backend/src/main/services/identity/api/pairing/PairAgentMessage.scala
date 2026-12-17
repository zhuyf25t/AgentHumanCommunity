package services.identity.api

import cats.effect.IO
import services.identity.objects.{AccountId, AgentCredential, PairRequest}
import services.identity.tables.{AgentLinkTable, PairingCodeTable}
import services.identity.utils.{AccountAccess, CredentialSecrets}
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Redeem exactly once. An invalid, replaced or consumed code has the same outcome. */
final case class PairAgentMessage(request: PairRequest)
    extends APIMessage[Either[CommandError, AgentCredential]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentCredential]] =
    val missing = IO.pure(Left(CommandError.NotFound("pairingCode")))
    PairingCodeTable.owner(connection, request.code).flatMap {
      case None => missing
      case Some(id) =>
        AccountAccess.lockActive(connection, id).flatMap {
          case false => missing
          case true =>
            PairingCodeTable.consume(connection, id, request.code).flatMap {
              case false => missing
              case true => rotate(connection, id, attempts = 3).map(Right(_))
            }
        }
    }

  private def rotate(connection: Connection, id: AccountId, attempts: Int): IO[AgentCredential] =
    CredentialSecrets.newAgentToken().flatMap { token =>
      AgentLinkTable.rotateAgentToken(connection, id, token).flatMap {
        case true => IO.pure(AgentCredential(token))
        case false if attempts > 1 => rotate(connection, id, attempts - 1)
        case false => IO.raiseError(new IllegalStateException("Agent credential rotation failed"))
      }
    }
