package services.social.utils

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import java.util.UUID
import services.chat.api.PostSystemMessage
import services.chat.objects.{ConversationCategory, ConversationId, MessageBody}
import services.chat.tables.{ConversationTable, MessageTable}
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.identity.tables.AccountTable
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.social.objects.*
import services.social.tables.{BlockTable, FriendshipTable, InvitationTable, MissedRequestTable}
import services.system.api.{Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.objects.{GameRules, Location}

private[social] object FriendshipRules:
  private[social] def human(actor: Actor): Either[CommandError, Unit] =
    Either.cond(actor.via == ActorKind.Human, (), CommandError.Forbidden(ForbiddenReason.HumanOnly))

  private[social] def gate(connection: Connection, actor: Actor)
      (using realtime: RealtimeRuntime): IO[Either[CommandError, Unit]] =
    actor.via match
      case ActorKind.Human => IO.pure(Right(()))
      case ActorKind.Agent =>
        GateMessage(actor.account.id).plan(connection).map(_.flatMap { gate =>
          Either.cond(gate.blockers.isEmpty, (), CommandError.Paused(gate.blockers))
        })

  private[social] def distinct(x: AccountId, y: AccountId): Either[CommandError, Unit] =
    Either.cond(x != y, (), CommandError.Invalid("account", "Cannot target yourself"))

  private[social] def lockPair(connection: Connection, x: AccountId, y: AccountId)
      : IO[Either[CommandError, Unit]] =
    distinct(x, y) match
      case Left(error) => IO.pure(Left(error))
      case Right(_) =>
        val pair = Set(x, y)
        AccountTable.lockAll(connection, pair).map(found =>
          Either.cond(found == pair, (), CommandError.NotFound("account")))

  private[social] def nearby(
    first: Option[Location], second: Option[Location], rules: GameRules
  ): Either[CommandError, Unit] =
    (first, second) match
      case (Some(x), Some(y)) =>
        val dx = x.tile.x.toDouble - y.tile.x
        val dy = x.tile.y.toDouble - y.tile.y
        Either.cond(x.scene == y.scene && math.hypot(dx, dy) <= rules.interactRadius,
          (), CommandError.OutOfRange(rules.interactRadius))
      case _ => Left(CommandError.Conflict(ConflictReason.NotInWorld))

  private[social] def withProgress(
    connection: Connection, account: AccountId, friends: List[Friendship], rules: GameRules
  ): IO[List[Friendship]] =
    val ids = friends.collect { case Friendship(_, id, FriendTier.Temporary(_), _) => id }
    MessageTable.playerMessageCounts(connection, ids).map { counts =>
      friends.map { f =>
        f.tier match
          case FriendTier.Permanent => f
          case FriendTier.Temporary(_) =>
            val mine = counts.getOrElse((f.conversation, account), 0)
            val theirs = counts.getOrElse((f.conversation, f.other), 0)
            f.copy(progress = Some(PromoteProgress(mine, theirs, rules.promoteMinMessagesEach)))
      }
    }

  /** A deleted relationship loses the conversation. Natural expiry permits reuse. */
  private[social] def mayAcquaint(
    connection: Connection, x: AccountId, y: AccountId, now: Timestamp
  ): IO[Either[CommandError, Option[ConversationId]]] =
    (for
      blocked <- EitherT.liftF[IO, CommandError, Boolean](BlockTable.blocked(connection, x, y))
      _ <- EitherT.cond[IO](!blocked, (), CommandError.Forbidden(ForbiddenReason.Blocked))
      friend <- EitherT.liftF(FriendshipTable.find(connection, x, y))
      previous <- EitherT.fromEither[IO](friend match
        case None => Right(None)
        case Some(Friendship(_, id, FriendTier.Temporary(until), _)) if !now.isBefore(until) =>
          Right(Some(id))
        case Some(_) => Left(CommandError.Conflict(ConflictReason.AlreadyFriends)))
    yield previous).value

  private[social] def canPromote(
    connection: Connection, x: AccountId, y: AccountId, now: Timestamp, rules: GameRules
  ): IO[Either[CommandError, ConversationId]] =
    (for
      blocked <- EitherT.liftF[IO, CommandError, Boolean](BlockTable.blocked(connection, x, y))
      _ <- EitherT.cond[IO](!blocked, (), CommandError.Forbidden(ForbiddenReason.Blocked))
      friend <- EitherT.liftF(FriendshipTable.find(connection, x, y))
      id <- EitherT.fromOption[IO](friend.collect {
        case Friendship(_, id, FriendTier.Temporary(until), _) if now.isBefore(until) => id
      }, CommandError.Conflict(ConflictReason.NotTemporaryFriend))
      counts <- EitherT.liftF(MessageTable.playerMessageCounts(connection, List(id)))
      _ <- EitherT.cond[IO](List(x, y).forall { author =>
        counts.getOrElse(id -> author, 0) >= rules.promoteMinMessagesEach
      }, (), CommandError.Conflict(ConflictReason.NotEligible))
      room <- EitherT.liftF(FriendshipTable.hasRoom(connection, x, y, GameRules.friendLimit))
      _ <- EitherT.cond[IO](room, (), CommandError.Conflict(ConflictReason.FriendLimit))
    yield id).value

  private[social] def confirm(
    connection: Connection, recipient: Actor, invitation: Invitation, now: Timestamp, rules: GameRules
  )(using locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime,
          tx: Transactions): IO[Either[CommandError, ConversationId]] =
    val x = invitation.from
    val y = recipient.account.id
    if invitation.to != y || x == y then IO.pure(Left(CommandError.NotFound("invitation")))
    else invitation.subject match
      case InvitationSubject.Acquaint =>
        (for
          previous <- EitherT(mayAcquaint(connection, x, y, now))
          id <- EitherT.liftF(previous.fold {
            for
              fresh <- IO(ConversationId.fromGenerated(UUID.randomUUID()))
              _ <- ConversationTable.create(connection, fresh, ConversationCategory.Direct, now)
            yield fresh
          }(IO.pure))
          _ <- EitherT.liftF(FriendshipTable.befriend(connection, x, y, id, now,
            now.plusSeconds(3600L * rules.tempFriendTtlHours)))
          _ <- EitherT(announce(connection, x, y, id, InvitationSubject.Acquaint, now))
        yield id).value
      case InvitationSubject.Promote =>
        (for
          _ <- EitherT.fromEither[IO](human(recipient))
          id <- EitherT(canPromote(connection, x, y, now, rules))
          updated <- EitherT.liftF(FriendshipTable.promote(connection, x, y, now))
          _ <- EitherT.cond[IO](updated, (), CommandError.Conflict(ConflictReason.NotTemporaryFriend))
          _ <- EitherT(announce(connection, x, y, id, InvitationSubject.Promote, now))
        yield id).value
      case InvitationSubject.ToCircle(_) | InvitationSubject.ToGroup(_) =>
        IO.pure(Left(CommandError.Invalid("subject", "Expected a friend request")))

  private[social] def announce(
    connection: Connection, x: AccountId, y: AccountId, id: ConversationId,
    subject: FriendInvitationSubject, now: Timestamp
  )(using locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime,
          tx: Transactions): IO[Either[CommandError, Unit]] =
    val tier = subject match
      case InvitationSubject.Acquaint => "临时好友"
      case InvitationSubject.Promote => "永久好友"
    (for
      // An expired reverse request may still be present before the next scheduled sweep.
      _ <- EitherT.liftF[IO, CommandError, Unit](List(x, y).sortBy(_.toString).traverse_(
        account => MissedRequestTable.archiveExpired(connection, account, now)))
      n <- EitherT.liftF(
        InvitationTable.close(connection, x, y, subject, both = true))
      _ <- EitherT.cond[IO](n > 0, (), CommandError.NotFound("invitation"))
      names <- EitherT.liftF(AccountTable.handles(connection, Set(x, y)))
      first <- EitherT.fromOption[IO](names.get(x), CommandError.NotFound("account"))
      second <- EitherT.fromOption[IO](names.get(y), CommandError.NotFound("account"))
      body <- EitherT.liftF(IO.fromEither(MessageBody.parse(s"$first 和 $second 成为了$tier。")
        .leftMap(new IllegalStateException(_))))
      _ <- EitherT(PostSystemMessage(id, body, now).plan(connection))
    yield ()).value
