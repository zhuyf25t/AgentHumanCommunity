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
import services.social.api.SocialRuntime
import services.social.objects.*
import services.social.tables.*
import services.system.api.{Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, Timestamp}
import services.world.api.{CircleDestinationMessage, GetWorldSightMessage, SetBodyMessage, UpdateBodyCircleMessage, WorldRuntime}
import services.world.objects.{BodyState, GameRules, WorldRevision}

private[social] object CircleMembership:
  private[social] def announce(connection: Connection, circle: Circle, text: String, now: Timestamp)(
      using locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime, tx: Transactions
  ): EitherT[IO, CommandError, Unit] =
    for
      body <- EitherT.fromEither[IO](MessageBody.parse(text).leftMap(reason =>
        CommandError.Invalid("body", reason): CommandError))
      _ <- EitherT(PostSystemMessage(circle.conversation, body, now).plan(connection))
    yield ()

  private[social] def closeInvitation(connection: Connection, inv: Invitation, accepted: Boolean,
      now: Timestamp, rules: GameRules)(using realtime: RealtimeRuntime, tx: Transactions): IO[Unit] =
    SocialSignals.publish(connection, SocialEvent.InvitationClosed(inv, accepted), Set(inv.from, inv.to)) *>
      InvitationFlow.refresh(connection, inv.to, now, rules).void

  private[social] def lastActivity(connection: Connection, circle: Circle): IO[Timestamp] =
    for
      entries <- MessageTable.lastMessageAt(connection, List(circle.conversation))
      latest <- entries.get(circle.conversation).fold(CircleTable.createdAt(connection, circle.id))(IO.pure)
      baseline <- CircleTable.idleSince(connection, circle.id)
    yield baseline.filter(latest.isBefore).getOrElse(latest)

  private[social] def enter(connection: Connection, circle: Circle, account: AccountId,
      now: Timestamp, rules: GameRules)(using locks: KeyedLocks[ConversationId],
      realtime: RealtimeRuntime, tx: Transactions): IO[Either[CommandError, Circle]] =
    (for
      _ <- CircleAccess.check(circle.phase != CirclePhase.Dissolved,
        CommandError.Conflict(ConflictReason.CircleDissolved))
      _ <- CircleAccess.check(!circle.members.contains(account),
        CommandError.Conflict(ConflictReason.AlreadyMember))
      added <- EitherT.liftF(CircleMemberTable.addMember(connection, circle.id, account, now))
      _ <- CircleAccess.check(added, CommandError.Conflict(ConflictReason.AlreadyMember))
      _ <- EitherT.liftF(circle.phase match
        case CirclePhase.Proposed(_) =>
          CircleTable.setPhase(connection, circle.id, CirclePhase.Forming(now.plusSeconds(rules.formingSec)))
        case CirclePhase.Forming(_) | CirclePhase.Settled(_) | CirclePhase.Dissolved => IO.unit)
      names <- EitherT.liftF(AccountTable.handles(connection, Set(account)))
      handle <- EitherT.fromOption[IO](names.get(account), CommandError.NotFound("account"): CommandError)
      _ <- announce(connection, circle, s"@$handle 加入了圈子。", now)
      fresh <- EitherT.fromOptionF(CircleTable.get(connection, circle.id),
        CommandError.NotFound("circle"): CommandError)
    yield fresh).value

  private[social] enum EndReason:
    case Ordinary, Vacant, Silent, InvalidScene

  private[social] def dissolve(connection: Connection, circle: Circle, reason: EndReason,
      now: Timestamp, rules: GameRules)(using runtime: SocialRuntime, locks: KeyedLocks[ConversationId],
      realtime: RealtimeRuntime, tx: Transactions): IO[Either[CommandError, Circle]] =
    val text = reason match
      case EndReason.Ordinary => "圈子已消散。"
      case EndReason.Vacant => s"圈内连续 ${GameRules.scatteredExpireSec / 60} 分钟无人且无人发言，圈子已消散。"
      case EndReason.Silent => s"连续 ${rules.settledIdleExpireHours} 小时无人发言，圈子已消散。"
      case EndReason.InvalidScene => "场景变更后圈心已失效，圈子已消散。"
    if circle.phase == CirclePhase.Dissolved then IO.pure(Right(circle))
    else (for
      before <- EitherT.liftF[IO, CommandError, List[Invitation]](InvitationTable.forCircle(connection, circle.id))
      _ <- CircleAccess.lockAccounts(connection, before.map(_.to).toSet)
      invites <- EitherT.liftF(InvitationTable.forCircle(connection, circle.id))
      delivered <- EitherT.liftF(InvitationTable.deliveredCircleRecipients(connection, circle.id))
      _ <- EitherT.liftF(CircleTable.setPhase(connection, circle.id, CirclePhase.Dissolved))
      archived <- EitherT.liftF(MissedRequestTable.archiveCircle(connection, circle.id, now))
      _ <- EitherT.liftF(IO.raiseUnless(archived == invites.size)(
        new IllegalStateException("Incomplete circle invitation archive")))
      _ <- EitherT.liftF(CircleArrivalTable.clearCircle(connection, circle.id))
      _ <- EitherT.liftF(invites.traverse_ { inv =>
        if delivered.contains(inv.to) then closeInvitation(connection, inv, false, now, rules)
        else InvitationFlow.refresh(connection, inv.to, now, rules).void
      })
      _ <- announce(connection, circle, text, now)
      _ <- EitherT.liftF(connection.afterCommit(
        runtime.scattered.update(_ - circle.id) *> runtime.vacant.update(_ - circle.id) *>
          runtime.circleRoutes.update(_.filterNot(_._2._1 == circle.id))))
    yield circle.copy(phase = CirclePhase.Dissolved)).value

  private[social] def guideAgent(connection: Connection, account: AccountId, circle: Circle,
      expected: WorldRevision)(using world: WorldRuntime, runtime: SocialRuntime): IO[Either[CommandError, Unit]] =
    val change =
      if circle.phase == CirclePhase.Dissolved then EitherT.rightT[IO, CommandError](())
      else if circle.members.contains(account) then
        for
          _ <- EitherT(UpdateBodyCircleMessage(circle.id, CircleRules.landmark(circle)).plan(connection))
          _ <- EitherT(SetBodyMessage(account, BodyState.Stay(circle.id), expected).plan(connection))
          _ <- EitherT.liftF(connection.afterCommit(runtime.circleRoutes.update(_ - account)))
        yield ()
      else
        EitherT(CircleDestinationMessage(account, circle.center).plan(connection)).flatMap {
          case Some(destination) if destination.scene == circle.center.scene =>
            // The next sweep may continue only this exact plan. A later user movement
            // rotates the revision even if it happens to target the very same tile.
            for
              _ <- EitherT(SetBodyMessage(account, BodyState.GoTo(destination.tile), expected).plan(connection))
              fresh <- EitherT(GetWorldSightMessage(account).plan(connection))
              _ <- EitherT.liftF(connection.afterCommit(runtime.circleRoutes.update(
                _.updated(account, (circle.id, fresh.revision)))))
            yield ()
          case _ => EitherT.rightT[IO, CommandError](())
        }
    change.value.map {
      case Left(CommandError.Paused(_)) | Left(CommandError.Invalid("target", "unavailable")) |
           Left(CommandError.Conflict(ConflictReason.NotInWorld | ConflictReason.NoFreeLanding)) =>
        Right(())
      case other => other
    }
