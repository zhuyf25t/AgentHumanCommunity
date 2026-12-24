package services.chat.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.*
import services.chat.tables.{ConversationTable, MessageTable}
import services.chat.utils.{ChatAccess, ChatDelivery, RiskFlags}
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.social.api.{CheckConversationAccessMessage, ConversationAudienceMessage}
import services.social.tables.FriendshipTable
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.api.{SpendMpMessage, WorldRuntime}
import services.world.objects.{Mp, SpendingScope}

/** Authorize even a retry. A successful new write, its MP charge and friendship renewal
  * share this connection. Only a committed write can enqueue a Posted event.
  */
final case class SendMessage(
  actor: Actor, conversation: ConversationId, body: MessageBody, key: IdempotencyKey
)(using world: WorldRuntime, realtime: RealtimeRuntime, locks: KeyedLocks[ConversationId], tx: Transactions)
    extends APIMessage[Either[CommandError, Message]]:
  private val account = actor.account.id
  private val conflict: CommandError = CommandError.Conflict(ConflictReason.IdempotencyKey)

  override def plan(connection: Connection): IO[Either[CommandError, Message]] =
    (for
      _ <- EitherT.liftF[IO, CommandError, Unit](world.pinArt(connection).void)
      _ <- ChatAccess.agentGate(connection, actor)
      channel <- EitherT(CheckConversationAccessMessage(actor, conversation, AccessMode.Write).plan(connection))
      _ <- EitherT.liftF(MessageTable.lockKey(connection, account, key))
      locked <- EitherT.liftF(ConversationTable.lock(connection, conversation))
      _ <- EitherT.cond[IO](locked, (), CommandError.NotFound("conversation"))
      existing <- EitherT.liftF(MessageTable.byKey(connection, account, key))
      result <- existing match
        case Some(original) =>
          EitherT.cond[IO](original.conversation == conversation && original.body == body, original, conflict)
        case None =>
          val rules = world.gameRules
          append(connection, channel, rules.messageCost, rules.tempFriendTtlHours)
    yield result).value

  private def append(
    connection: Connection, channel: ConversationKind, messageCost: Mp, tempFriendTtlHours: Int
  ): EitherT[IO, CommandError, Message] =
    val scope = channel match
      case ConversationKind.InCircle(_)                         => SpendingScope.InSceneOnly
      case ConversationKind.Direct | ConversationKind.InGroup(_) => SpendingScope.AtlasAllowed
    for
      _ <- EitherT(SpendMpMessage(account, messageCost, scope).plan(connection))
      _ <- channel match
        case ConversationKind.InCircle(_) =>
          EitherT(CheckConversationAccessMessage(actor, conversation, AccessMode.Write).plan(connection))
            .ensure(CommandError.Forbidden(ForbiddenReason.Conversation))(_ == channel)
            .map(_ => ())
        case ConversationKind.Direct | ConversationKind.InGroup(_) => EitherT.rightT[IO, CommandError](())
      tail <- EitherT.liftF(MessageTable.tail(connection, conversation))
      seq <- EitherT.liftF(IO.fromEither(MessageSeq.next(tail).left.map(new IllegalStateException(_))))
      at <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      posted = Message(conversation, seq, Author.Player(account, actor.via), body, RiskFlags.detect(body), at)
      inserted <- EitherT.liftF(MessageTable.insert(connection, posted, Some(key)))
      _ <- EitherT.cond[IO](inserted, (), conflict)
      _ <- EitherT.liftF(IO.whenA(channel == ConversationKind.Direct) {
        FriendshipTable.extend(connection, conversation, account, at.plusSeconds(3600L * tempFriendTtlHours))
      })
      audience <- EitherT(ConversationAudienceMessage(conversation).plan(connection))
      _ <- EitherT.liftF(ChatDelivery.stage(connection, posted, audience))
    yield posted
