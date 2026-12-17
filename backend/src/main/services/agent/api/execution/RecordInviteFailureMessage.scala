package services.agent.api

import cats.effect.IO
import services.agent.objects.AgentAction
import services.agent.utils.InviteReplay
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason, IdempotencyKey, Timestamp}

/** 原业务事务回滚并归还连接后，用独立短事务只记录首次已确定的拒绝。 */
private[agent] final case class RecordInviteFailureMessage(
  account: AccountId, action: AgentAction.InviteTo, key: IdempotencyKey, error: CommandError
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val conflict = CommandError.Conflict(ConflictReason.IdempotencyKey)
    IO.realTimeInstant.map(Timestamp.fromInstant).flatMap { at =>
      InviteReplay.read(connection, account, action, key, at).flatMap {
        case Some(Left(`conflict`)) => IO.pure(Left(conflict))
        case Some(_) => IO.pure(Right(()))
        case None => InviteReplay.save(connection, account, action, key, Left(error), at).flatMap {
          case true => IO.pure(Right(()))
          case false => IO.raiseError(new IllegalStateException("Failed to persist AgentAct rejection"))
        }
      }
    }
