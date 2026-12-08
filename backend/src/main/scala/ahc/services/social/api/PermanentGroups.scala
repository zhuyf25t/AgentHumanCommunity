package ahc.services.social.api

import ahc.services.chat.api.ChatApi
import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.objects.{Actor, ActorKind}
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.*
import ahc.services.social.tables.{GroupTables, SocialTables}
import ahc.services.world.objects.GameRules
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import doobie.{ConnectionIO, Transactor}
import doobie.implicits.*
import java.util.UUID

private[social] final class PermanentGroups(xa: Transactor[IO], chat: ChatApi, events: SocialEvents, clock: IO[Timestamp]):
  private type Result[A] = EitherT[ConnectionIO, CommandError, A]
  private case class Change[A](value: A, afterCommit: IO[Unit])
  private val memberLimit = GameRules.groupMemberLimit

  private def run[A](work: Result[Change[A]]): IO[Either[CommandError, A]] =
    IO.uncancelable { _ =>
      work.value.transact(xa).flatMap(_.traverse(change => change.afterCommit.as(change.value)))
    }

  private def human[A](actor: Actor)(work: => IO[Either[CommandError, A]]): IO[Either[CommandError, A]] =
    if actor.via == ActorKind.Human then work else IO.pure(Left(CommandError.Forbidden("humanOnly")))

  private def require(ok: Boolean, error: CommandError): Result[Unit] = EitherT.cond[ConnectionIO](ok, (), error)

  private def locked(id: GroupId): Result[Group] =
    EitherT.fromOptionF(GroupTables.lock(id), CommandError.NotFound("group"): CommandError)

  private def publish(audience: Set[AccountId], event: SocialEvent): IO[Unit] =
    IO.defer(events.publish(audience, event)).handleErrorWith(e =>
      IO.println(s"群事件发布失败（${e.getClass.getSimpleName}）"))

  private def sent(inv: Invitation): IO[Unit] =
    publish(Set(inv.from, inv.to), SocialEvent.InvitationSent(inv))

  private def changed(group: Group, others: List[AccountId]): IO[Unit] =
    publish(group.members.toSet ++ others, SocialEvent.GroupChanged(group))

  private def closed(inv: Invitation, accept: Boolean): IO[Unit] =
    publish(Set(inv.from, inv.to), SocialEvent.InvitationClosed(inv, accept))

  private def refresh(id: AccountId, now: Timestamp): IO[Unit] =
    SocialTables.refreshInbox(id, now).transact(xa).flatMap(_.traverse_(sent))

  private def announce(id: ConversationId, text: String, now: Timestamp): ConnectionIO[IO[Unit]] =
    ChatApi.groupAnnouncement(id, text, now).map(chat.publishPosted)

  // The caller holds the group row lock. A queued invitation still counts as an unanswered ballot.
  private def settle(group: Group, now: Timestamp, others: List[AccountId]): ConnectionIO[Change[Group]] =
    group.phase match
      case GroupPhase.Active | GroupPhase.Dissolved => Change(group, changed(group, others)).pure[ConnectionIO]
      case GroupPhase.Voting(deadline, needed) =>
        GroupTables.pending(group.id).flatMap { pending =>
          val recipients = pending.map(_._1.to)
          if pending.nonEmpty && now.isBefore(deadline) then
            Change(group, changed(group, others ++ recipients)).pure[ConnectionIO]
          else for
            origin <- GroupTables.originChat(group.id)
            _ <- SocialTables.archiveExpiredGroup(group.id, now)
            result <- if group.members.size >= needed then
              val active = group.copy(phase = GroupPhase.Active)
              val text = s"永久群「${group.name.value}」成立"
              for
                _ <- GroupTables.activate(group.id)
                toGroup <- announce(group.conversation, text, now)
                toCircle <- announce(origin, text, now)
              yield Change(active, toGroup *> toCircle)
            else for
              _ <- GroupTables.delete(group)
              toCircle <- announce(origin, "人数不足，未能成立", now)
            yield Change(group, toCircle)
          yield Change(result.value, result.afterCommit *> pending.traverse_((inv, _) => closed(inv, false) *> refresh(inv.to, now)) *>
            changed(result.value, others ++ recipients))
        }

  def save(actor: Actor, req: SaveAsGroupRequest): IO[Either[CommandError, Group]] = human(actor) {
    val me = actor.account.id
    clock.flatMap { now =>
      run(for
        circle <- EitherT.fromOptionF(SocialTables.lockCircle(req.circle), CommandError.NotFound("circle"): CommandError)
        _ <- require(circle.creator == me, CommandError.Forbidden("circleOwner"))
        _ <- require(circle.phase.isInstanceOf[CirclePhase.Settled], CommandError.Conflict("notSettled"))
        exists <- EitherT.liftF(GroupTables.voting(circle.id))
        _ <- require(!exists, CommandError.Conflict("votePending"))
        deadline = now.plusSeconds(GameRules.groupVoteHours * 3600L)
        needed = GameRules.default.settleQuorum
        group = Group(GroupId(UUID.randomUUID()), ConversationId(UUID.randomUUID()), req.name, me, List(me),
          GroupPhase.Voting(deadline, needed))
        _ <- EitherT.liftF(ChatApi.createGroupConversation(group.conversation, now) *>
          GroupTables.create(group, circle.id, deadline, needed, now))
        candidates = circle.members.filterNot(_ == me).sortBy(_.value.toString)
        recipients <- EitherT.liftF(candidates.filterA(to => SocialTables.blocked(me, to).map(!_)))
        invites <- EitherT.liftF(recipients.traverse(to =>
          SocialTables.saveInvite(Invitation(me, to, InvitationSubject.ToGroup(group.id), Some(deadline)), None, now)))
        notice <- EitherT.liftF(announce(circle.conversation, s"${actor.account.handle.value} 发起把本圈保存为永久群，请在 24 小时内选择", now))
        result <- EitherT.liftF(settle(group, now, recipients))
      yield Change(result.value, notice *> invites.flatMap(_._2).traverse_(sent) *> result.afterCommit))
    }
  }

  private def eligible(owner: AccountId, to: AccountId): Result[Unit] =
    for
      blocked <- EitherT.liftF(SocialTables.blocked(owner, to))
      _ <- require(!blocked, CommandError.Forbidden("blocked"))
      friend <- EitherT.liftF(SocialTables.friendship(owner, to))
      _ <- require(friend.exists(_.tier == FriendTier.Permanent), CommandError.Forbidden("permanentFriend"))
    yield ()

  def invite(actor: Actor, req: GroupInviteRequest): IO[Either[CommandError, Invitation]] = human(actor) {
    clock.flatMap { now => run(for
      group <- locked(req.group)
      _ <- require(group.owner == actor.account.id, CommandError.Forbidden("groupOwner"))
      _ <- require(group.phase != GroupPhase.Dissolved, CommandError.Conflict("groupDissolved"))
      _ <- require(group.phase == GroupPhase.Active, CommandError.Conflict("groupVoting"))
      _ <- require(!group.members.contains(req.to), CommandError.Conflict("alreadyMember"))
      _ <- require(group.members.size < memberLimit, CommandError.Conflict("groupFull"))
      _ <- eligible(group.owner, req.to)
      pending <- EitherT.liftF(GroupTables.pending(group.id))
      _ <- require(!pending.exists(_._1.to == req.to), CommandError.Conflict("invitationPending"))
      inv = Invitation(group.owner, req.to, InvitationSubject.ToGroup(group.id), None)
      saved <- EitherT.liftF(SocialTables.saveInvite(inv, None, now))
    yield Change(saved._1, saved._2.traverse_(sent))) }
  }

  def respond(actor: Actor, req: GroupRespondRequest): IO[Either[CommandError, Group]] = human(actor) {
    val me = actor.account.id
    clock.flatMap { now => run(for
      group <- locked(req.group)
      _ <- require(group.phase != GroupPhase.Dissolved, CommandError.Conflict("groupDissolved"))
      _ <- require(group.phase match
        case GroupPhase.Voting(deadline, _) => now.isBefore(deadline)
        case _ => true, CommandError.Conflict("voteExpired"))
      pending <- EitherT.liftF(GroupTables.pending(group.id))
      inv <- EitherT.fromOption[ConnectionIO](pending.collectFirst { case (i, false) if i.to == me => i },
        CommandError.NotFound("invitation"): CommandError)
      _ <- require(!req.accept || group.members.size < memberLimit, CommandError.Conflict("groupFull"))
      _ <- if req.accept && group.phase == GroupPhase.Active then eligible(group.owner, me) else EitherT.rightT[ConnectionIO, CommandError](())
      _ <- EitherT.liftF(GroupTables.close(group.id, me) *> GroupTables.join(group.id, me, now).whenA(req.accept))
      updated <- EitherT.liftF(GroupTables.get(group.id))
      result <- EitherT.liftF(settle(updated, now, List(me)))
    yield Change(result.value, closed(inv, req.accept) *> refresh(me, now) *> result.afterCommit)) }
  }

  def leave(actor: Actor, req: GroupRequest): IO[Either[CommandError, Unit]] =
    val me = actor.account.id
    clock.flatMap { now => run(for
      group <- locked(req.group)
      _ <- require(!group.phase.isInstanceOf[GroupPhase.Voting], CommandError.Conflict("groupVoting"))
      _ <- require(group.members.contains(me), CommandError.Forbidden("groupMember"))
      _ <- EitherT.liftF(GroupTables.leave(group.id, me))
      remaining = group.members.filterNot(_ == me)
      // 主人反馈 2026-12-08：退到不足成群人数（3 人）就自动解散，剩下的人保留只读记录，直到各自删除（= 退出已解散的群）。
      quorum = GameRules.default.settleQuorum
      dissolving = group.phase == GroupPhase.Active && remaining.nonEmpty && remaining.size < quorum
      // Invitations from the departing owner do not authorize admission by the successor; a dissolved group admits nobody.
      pending <- EitherT.liftF(if me == group.owner || dissolving then GroupTables.pending(group.id)
                               else List.empty[(Invitation, Boolean)].pure[ConnectionIO])
      _ <- EitherT.liftF(pending.traverse_((inv, _) => GroupTables.close(group.id, inv.to)))
      owner = remaining.headOption.filter(_ => me == group.owner).getOrElse(group.owner)
      _ <- EitherT.liftF(if remaining.isEmpty then GroupTables.delete(group)
                        else GroupTables.owner(group.id, owner).whenA(me == group.owner))
      _ <- EitherT.liftF(GroupTables.dissolve(group.id, now).whenA(dissolving))
      notice <- EitherT.liftF(if dissolving then announce(group.conversation, s"成员不足 $quorum 人，群已解散；记录仍可查看", now)
                              else IO.unit.pure[ConnectionIO])
      phase = if dissolving then GroupPhase.Dissolved else group.phase
    yield Change((), notice *> pending.traverse_((i, _) => closed(i, false) *> refresh(i.to, now)) *>
      changed(group.copy(owner = owner, members = remaining, phase = phase), me :: pending.map(_._1.to)))) }

  def sweep(now: Timestamp): IO[Unit] =
    GroupTables.due(now).transact(xa).flatMap(_.traverse_ { id =>
      IO.uncancelable { _ => GroupTables.lock(id).flatMap {
        case Some(g) if g.phase.isInstanceOf[GroupPhase.Voting] => settle(g, now, Nil).map(_.afterCommit)
        case _ => IO.unit.pure[ConnectionIO]
      }.transact(xa).flatten }
    })
