package services.social.utils

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.api.PostSystemMessage
import services.chat.objects.{ConversationId, MessageBody}
import services.chat.tables.MessageTable
import services.identity.objects.AccountId
import services.identity.tables.AccountTable
import services.realtime.api.RealtimeRuntime
import services.social.utils.CircleRules.EndReason
import services.social.objects.*
import services.social.tables.*
import services.system.api.{Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, Timestamp}
import services.world.objects.GameRules

private[social] object CircleMembership:
  private[social] def announce(connection: Connection, circle: Circle, text: String, now: Timestamp)(
      using locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime, tx: Transactions
  ): EitherT[IO, CommandError, Unit] =
    for
      body <- EitherT.fromEither[IO](MessageBody.parse(text).leftMap(reason =>
        CommandError.Invalid("body", reason): CommandError))
      _ <- EitherT(PostSystemMessage(circle.conversation, body, now).plan(connection))
    yield ()

  private[social] def lastActivity(connection: Connection, circle: Circle): IO[Timestamp] =
    for
      entries <- MessageTable.lastMessageAt(connection, List(circle.conversation))
      latest <- entries.get(circle.conversation).fold(CircleTable.createdAt(connection, circle.id))(IO.pure)
    yield latest

  private[social] def enter(connection: Connection, circle: Circle, account: AccountId,
      now: Timestamp, rules: GameRules)(using locks: KeyedLocks[ConversationId],
      realtime: RealtimeRuntime, tx: Transactions): IO[Either[CommandError, Circle]] =
    (for
      _ <- CircleAccess.check(CircleRules.active(circle.phase, now),
        CommandError.Conflict(ConflictReason.CircleDissolved))
      _ <- CircleAccess.check(!circle.members.contains(account),
        CommandError.Conflict(ConflictReason.AlreadyMember))
      added <- EitherT.liftF(CircleMemberTable.addMember(connection, circle.id, account, now))
      _ <- CircleAccess.check(added, CommandError.Conflict(ConflictReason.AlreadyMember))
      next = CircleRules.afterJoin(circle.phase, circle.members.size + 1, rules)
      _ <- EitherT.liftF(if next == circle.phase then IO.unit else CircleTable.setPhase(connection, circle.id, next))
      names <- EitherT.liftF(AccountTable.handles(connection, Set(account)))
      handle <- EitherT.fromOption[IO](names.get(account), CommandError.NotFound("account"): CommandError)
      _ <- announce(connection, circle, s"@$handle 加入了圈子。", now)
      _ <- if next != circle.phase then announce(connection, circle, "圈子已固定。", now)
           else EitherT.rightT[IO, CommandError](())
      fresh <- EitherT.fromOptionF(CircleTable.get(connection, circle.id),
        CommandError.NotFound("circle"): CommandError)
    yield fresh).value

  private[social] def dissolve(connection: Connection, circle: Circle, reason: EndReason,
      now: Timestamp, rules: GameRules)(using locks: KeyedLocks[ConversationId],
      realtime: RealtimeRuntime, tx: Transactions): IO[Either[CommandError, Circle]] =
    val text = reason match
      case EndReason.Ordinary => "圈子已消散。"
      case EndReason.Silent => s"连续 ${rules.settledIdleExpireHours} 小时无人发言，圈子已消散。"
      case EndReason.ZoneClosed => "所在区域已关闭，圈子已消散。"
    if circle.phase == CirclePhase.Dissolved then IO.pure(Right(circle))
    else (for
      _ <- EitherT.liftF[IO, CommandError, Unit](CircleTable.setPhase(connection, circle.id, CirclePhase.Dissolved))
      _ <- announce(connection, circle, text, now)
    yield circle.copy(phase = CirclePhase.Dissolved)).value
