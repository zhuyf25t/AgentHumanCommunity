package services.agent.utils

import cats.effect.{IO, Ref}
import fs2.concurrent.SignallingRef
import services.agent.objects.*
import services.identity.objects.AccountId
import services.realtime.objects.DroppedCount
import services.social.objects.{Circle, CircleId}
import services.system.api.KeyedLocks
import services.system.objects.IdempotencyKey

final class AgentRuntime private[agent] (
  private[agent] val observeMaxWaitSec: Int,
  private[agent] val epoch: EventEpoch,
  private[agent] val boxes: Ref[IO, Map[AccountId, SignallingRef[IO, AgentMailbox]]],
  private[agent] val circles: Ref[IO, Map[CircleId, Circle]],
  private[agent] val dropped: Ref[IO, Option[DroppedCount]],
  private[agent] val inviteLocks: KeyedLocks[(AccountId, IdempotencyKey)],
  private[agent] val questionLocks: KeyedLocks[AccountId]
):
  private[agent] def mailbox(account: AccountId): IO[SignallingRef[IO, AgentMailbox]] =
    boxes.get.map(_.get(account)).flatMap {
      case Some(box) => IO.pure(box)
      case None =>
        val empty = AgentMailbox(EventBuffer(), 0L, 0L, false, AgentInbox(Vector.empty, Map.empty))
        SignallingRef[IO, AgentMailbox](empty).flatMap { candidate =>
          boxes.modify { all =>
            all.get(account) match
              case Some(box) => (all, box)
              case None => (all.updated(account, candidate), candidate)
          }
        }
    }
