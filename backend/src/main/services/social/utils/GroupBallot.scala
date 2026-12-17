package services.social.utils

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.api.PostSystemMessage
import services.chat.objects.{ConversationId, MessageBody}
import services.chat.tables.ConversationTable
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.identity.tables.AccountTable
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.*
import services.system.api.{Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.objects.GameRules

/** 群行由调用者持有至提交。参选名单在创建时固定，排队票也属于未答票。 */
private[social] object GroupBallot:
  private[social] def check(ok: Boolean, error: => CommandError): EitherT[IO, CommandError, Unit] =
    EitherT.cond[IO](ok, (), error)

  private[social] def human(actor: Actor): EitherT[IO, CommandError, Unit] =
    check(actor.via == ActorKind.Human, CommandError.Forbidden(ForbiddenReason.HumanOnly))

  private[social] def lockAccounts(
    connection: Connection, accounts: Set[AccountId]
  ): EitherT[IO, CommandError, Unit] =
    EitherT(AccountTable.lockAll(connection, accounts).map(locked =>
      Either.cond(locked == accounts, (), CommandError.NotFound("account"))))

  /** 预读只用于发现收件人。账号锁可与屏蔽、收件箱整理串行，之后必须重读。 */
  private[social] def lockRecipients(
    connection: Connection, group: GroupId, others: Set[AccountId]
  ): EitherT[IO, CommandError, Unit] =
    EitherT(InvitationTable.pendingGroup(connection, group).flatMap { requests =>
      lockAccounts(connection, others ++ requests.map(_.to)).value
    })

  private[social] def eligible(
    connection: Connection, owner: AccountId, to: AccountId
  ): IO[Either[CommandError, Unit]] =
    BlockTable.blocked(connection, owner, to).flatMap {
      case true => IO.pure(Left(CommandError.Forbidden(ForbiddenReason.Blocked)))
      case false => FriendshipTable.find(connection, owner, to).map { friendship =>
        Either.cond(friendship.exists(_.tier == FriendTier.Permanent), (),
          CommandError.Forbidden(ForbiddenReason.PermanentFriendRequired))
      }
    }

  private[social] def vacancy(group: Group, to: AccountId): EitherT[IO, CommandError, Unit] =
    for
      _ <- check(!group.members.contains(to), CommandError.Conflict(ConflictReason.AlreadyMember))
      _ <- check(group.members.sizeIs < GameRules.groupMemberLimit,
        CommandError.Conflict(ConflictReason.GroupFull))
    yield ()

  private[social] def lockChats(
    connection: Connection, chats: List[ConversationId]
  ): EitherT[IO, CommandError, Unit] =
    chats.distinct.sorted.traverse_ { id =>
      EitherT[IO, CommandError, Unit](ConversationTable.lock(connection, id).map(locked =>
        Either.cond(locked, (), CommandError.NotFound("conversation"))))
    }

  private[social] def announce(
    connection: Connection, chat: ConversationId, text: String, now: Timestamp
  )(using KeyedLocks[ConversationId], RealtimeRuntime, Transactions): EitherT[IO, CommandError, Unit] =
    for
      body <- EitherT.fromEither[IO](MessageBody.parse(text).leftMap[CommandError](
        reason => CommandError.Invalid("body", reason)))
      _ <- EitherT(PostSystemMessage(chat, body, now).plan(connection))
    yield ()

  private[social] def closed(
    connection: Connection, request: Invitation, accepted: Boolean
  )(using RealtimeRuntime, Transactions): IO[Unit] =
    SocialSignals.publish(connection, SocialEvent.InvitationClosed(request, accepted),
      Set(request.from, request.to))

  /** 仅在调用者持有全部收件人账号锁时撤回活动群邀请。 */
  private[social] def withdraw(
    connection: Connection, id: GroupId, now: Timestamp, rules: GameRules
  )(using RealtimeRuntime, Transactions): IO[Set[AccountId]] =
    for
      pending <- InvitationTable.pendingGroup(connection, id)
      delivered <- InvitationTable.deliveredGroupRecipients(connection, id)
      removed <- pending.filterA(i => InvitationTable.closeGroup(connection, id, i.to))
      visible = removed.filter(i => delivered.contains(i.to))
      _ <- visible.traverse_(i => closed(connection, i, accepted = false))
      _ <- removed.traverse_(i => InvitationFlow.refresh(connection, i.to, now, rules))
    yield visible.flatMap(i => List(i.from, i.to)).toSet

  private[social] def settle(
    connection: Connection, group: Group, now: Timestamp, others: Set[AccountId], rules: GameRules
  )(using locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime,
          tx: Transactions): IO[Either[CommandError, Group]] =
    group.phase match
      case GroupPhase.Active =>
        SocialSignals.group(connection, group, others).as(Right(group))
      case GroupPhase.Dissolved =>
        IO.pure(Left(CommandError.Conflict(ConflictReason.GroupDissolved)))
      case GroupPhase.Voting(deadline, needed) =>
        InvitationTable.pendingGroup(connection, group.id).flatMap { pending =>
          if now.isBefore(deadline) && pending.nonEmpty then
            SocialSignals.group(connection, group, others).as(Right(group))
          else
            finish(connection, group, needed, now, others, pending, rules).value
        }

  private[social] def finish(
    connection: Connection, group: Group, needed: Int, now: Timestamp,
    others: Set[AccountId], pending: List[Invitation], rules: GameRules
  )(using KeyedLocks[ConversationId], RealtimeRuntime, Transactions): EitherT[IO, CommandError, Group] =
    for
      origin <- EitherT.liftF[IO, CommandError, ConversationId](GroupTable.originChat(connection, group.id))
      delivered <- EitherT.liftF(InvitationTable.deliveredGroupRecipients(connection, group.id))
      archived <- EitherT.liftF(MissedRequestTable.archiveExpiredGroup(connection, group.id, now))
      // 同一轮的所有选票共用期限。部分归档意味着数据库状态不一致，整轮回滚。
      _ <- EitherT.liftF(IO.raiseUnless(archived == pending.size)(
        new IllegalStateException("Ballot invitations have inconsistent deadlines")))
      visible = pending.filter(i => delivered.contains(i.to))
      _ <- EitherT.liftF(visible.traverse_(i => closed(connection, i, accepted = false)))
      _ <- EitherT.liftF(pending.traverse_(i => InvitationFlow.refresh(connection, i.to, now, rules)))
      _ <- lockChats(connection, List(group.conversation, origin))
      result <-
        if group.members.sizeIs >= needed then
          val text = s"永久群「${group.name.text}」已成立，共 ${group.members.size} 名成员。"
          for
            _ <- EitherT.liftF[IO, CommandError, Unit](GroupTable.activate(connection, group.id))
            _ <- announce(connection, group.conversation, text, now)
            _ <- announce(connection, origin, text, now)
          yield group.copy(phase = GroupPhase.Active)
        else
          for
            deleted <- EitherT.liftF[IO, CommandError, Boolean](
              ConversationTable.deleteGroup(connection, group.conversation))
            _ <- check(deleted, CommandError.NotFound("conversation"))
            _ <- announce(connection, origin,
              s"同意人数不足 ${needed} 人，永久群「${group.name.text}」未成立。", now)
          yield group.copy(phase = GroupPhase.Dissolved, members = Nil)
      audience = others ++ group.members ++ visible.flatMap(i => List(i.from, i.to))
      _ <- EitherT.liftF(SocialSignals.group(connection, result, audience))
    yield result
