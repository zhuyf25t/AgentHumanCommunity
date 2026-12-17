package services.social.utils

import cats.effect.IO
import cats.syntax.all.*
import java.nio.charset.StandardCharsets
import java.util.UUID
import services.chat.api.SendMessage
import services.chat.objects.{ConversationId, MessageBody}
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.social.api.SocialRuntime
import services.social.objects.Opening
import services.system.api.{Connection, KeyedLocks, Transactions}
import services.system.objects.{IdempotencyKey, Timestamp}
import services.world.api.WorldRuntime

/** The arrival sequence is unique for a single round of greeting. */
private[social] object GreetingOpenings:
  private[social] def prepare(
    sender: Actor, body: MessageBody, key: IdempotencyKey, now: Timestamp
  ): Opening =
    val named = UUID.nameUUIDFromBytes(s"opening:$key".getBytes(StandardCharsets.UTF_8))
    Opening(sender, body, IdempotencyKey.fromGenerated(named), now.plusSeconds(24L * 3600L))

  private[social] def stage(
    connection: Connection, arrival: Long, opening: Option[Opening]
  )(using runtime: SocialRuntime): IO[Unit] =
    connection.hold(runtime.openingLocks.hold(arrival)) *>
      connection.afterCommit(runtime.openings.update { state =>
        opening.fold(state - arrival)(value => state.updated(arrival, value))
      })

  private[social] def deliver(
    connection: Connection, arrival: Long, reciprocal: Option[Opening],
    conversation: ConversationId, now: Timestamp
  )(using runtime: SocialRuntime, world: WorldRuntime, realtime: RealtimeRuntime,
          locks: KeyedLocks[ConversationId], tx: Transactions): IO[Unit] =
    connection.hold(runtime.openingLocks.hold(arrival)) *>
      connection.afterCommit {
        runtime.openings.modify(state => (state - arrival, state.get(arrival))).flatMap { first =>
          val lines = (first.toList ++ reciprocal.toList).filter(line => now.isBefore(line.until))
          val send = lines.traverse_ { line =>
            tx.run(SendMessage(line.sender, conversation, line.body, line.key)).attempt.flatMap {
              case Right(Right(_)) => IO.unit
              case Right(Left(error)) => IO.println(s"Opening rejected (${error.productPrefix})")
              case Left(error) => IO.println(s"Opening failed (${error.getClass.getSimpleName})")
            }
          }
          runtime.tasks.supervise(send).void
        }
      }
