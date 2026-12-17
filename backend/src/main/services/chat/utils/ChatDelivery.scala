package services.chat.utils

import cats.effect.{IO, Ref, Resource}
import services.chat.objects.{ChatEvent, ConversationId, Message}
import services.identity.objects.AccountId
import services.realtime.api.{PublishRealtimeMessage, RealtimeRuntime}
import services.realtime.objects.{BusItem, Event}
import services.system.api.{Connection, KeyedLocks, Transactions}
import services.system.objects.LocalKey

private[chat] object ChatDelivery:
  private val acquired = LocalKey.fresh[Ref[IO, Set[ConversationId]]]()
  private val logger = System.getLogger("services.chat.delivery")

  // The SQL row lock orders commits. Keep a second lock until the event is enqueued,
  // so a later commit cannot publish first. Reentrant only within this transaction.
  private[chat] def stage(
    connection: Connection, message: Message, audience: List[AccountId]
  )(using locks: KeyedLocks[ConversationId], tx: Transactions, realtime: RealtimeRuntime): IO[Unit] =
    val id = message.conversation
    val item = BusItem.Domain(audience.toSet, Event.Chat(ChatEvent.Posted(message)))
    val failure = IO.delay(logger.log(System.Logger.Level.WARNING,
      s"Chat delivery failed for conversation=$id seq=${message.seq}"))
    for
      held <- connection.once(acquired, Resource.eval(Ref.of[IO, Set[ConversationId]](Set.empty)))
      existing <- held.get
      _ <- IO.unlessA(existing.contains(id)) {
        connection.hold(locks.hold(id)) *> held.update(_ + id)
      }
      _ <- connection.afterCommit {
        tx.live(PublishRealtimeMessage(item)).attempt.flatMap {
          case Right(Right(())) => IO.unit
          case _                => failure
        }
      }
    yield ()
