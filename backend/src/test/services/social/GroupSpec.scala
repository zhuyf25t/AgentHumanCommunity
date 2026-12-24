package services.social

import cats.effect.{IO, Resource}
import cats.syntax.all.*
import io.circe.Json
import java.util.UUID
import scala.concurrent.duration.*
import services.chat.objects.*
import services.chat.tables.{ConversationTable, MessageTable}
import services.identity.objects.*
import services.identity.tables.AccountTable
import services.realtime.api.RealtimeRuntime
import services.social.api.*
import services.social.objects.*
import services.social.tables.*
import services.system.{ServerFixtures, TestDatabase}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.*
import services.world.api.WorldRuntime
import services.world.objects.{GameRules, Location, SceneId, Tile}

/** 通过公开 Table 写入独立测试数据，不绕过消息执行任何被测操作。 */
final class GroupSpec extends munit.CatsEffectSuite:
  override def munitIOTimeout = scala.concurrent.duration.DurationInt(180).seconds
  private val environment = ResourceSuiteLocalFixture("group database",
    for
      tx <- TestDatabase.isolated
      runtimes <- ServerFixtures.world(tx, GameRules.default.copy(pendingRequestCap = 1))
      locks <- Resource.eval(KeyedLocks.create[ConversationId])
    yield (tx, runtimes._2, runtimes._3, locks))

  override def munitFixtures = List(environment)

  private def scenario(
    run: (Transactions, WorldRuntime, RealtimeRuntime, KeyedLocks[ConversationId]) ?=> IO[Unit]
  ): IO[Unit] =
    val (tx, world, realtime, locks) = environment()
    run(using tx, world, realtime, locks).timeout(25.seconds)

  private def valid[E, A](result: Either[E, A]): A =
    result.fold(e => fail(e.toString), value => value)

  private def call[A](message: APIMessage[Either[CommandError, A]])(
    using tx: Transactions
  ): IO[A] =
    tx.run(message).map(result => valid(result))

  private def table[A](read: Connection => IO[A])(using Transactions): IO[A] =
    call[A](new APIMessage[Either[CommandError, A]]:
      override def plan(connection: Connection): IO[Either[CommandError, A]] =
        read(connection).map(Right(_))
    )

  private val name = valid(ChannelName.parse("天文社"))
  private def chat: ConversationId = ConversationId.fromGenerated(UUID.randomUUID())
  private def clock: IO[Timestamp] = IO.realTimeInstant.map(Timestamp.fromInstant)

  private def people(prefix: String, count: Int)(using Transactions): IO[Vector[Actor]] =
    table { c =>
      Vector.range(1, count + 1).traverse { i =>
        val id = valid(Json.fromString(UUID.randomUUID().toString).as[AccountId])
        val handle = valid(Handle.parse(s"$prefix$i"))
        val email = valid(Email.parse(s"$prefix$i@example.org"))
        val user = Account(id, email, handle)
        AccountTable.insert(c, user, UUID.randomUUID().toString).map { inserted =>
          assert(inserted)
          Actor(user, ActorKind.Human)
        }
      }
    }

  private def circle(actors: Vector[Actor])(using Transactions): IO[Circle] =
    table { c =>
      val ids = actors.map(_.account.id).toList
      val center = Location(valid(SceneId.parse("auditorium")), Tile(12, 8))
      val phase = CirclePhase.Settled
      for
        now <- clock
        source = Circle(CircleId.fromGenerated(UUID.randomUUID()), chat, ids.head, center, name,
          CirclePhase.Proposed(now.plusSeconds(60)), ids)
        _ <- ConversationTable.create(c, source.conversation, ConversationKind.InCircle(source.id), now)
        _ <- CircleTable.create(c, source, IdempotencyKey.fromGenerated(UUID.randomUUID()), ActorKind.Human, now)
        _ <- ids.traverse_(id => CircleMemberTable.addMember(c, source.id, id, now))
        _ <- CircleTable.setPhase(c, source.id, phase)
      yield source.copy(phase = phase)
    }

  private def seedGroup(
    source: Circle, joined: Vector[Actor], deadline: Timestamp, activate: Boolean
  )(using Transactions): IO[Group] =
    table { c =>
      val members = joined.map(_.account.id).toList
      val at = deadline.plusSeconds(-86400L)
      val candidate = Group(GroupId.fromGenerated(UUID.randomUUID()), chat, name, source.creator, members,
        GroupPhase.Voting(deadline, GameRules.groupMinMembers))
      for
        _ <- ConversationTable.create(c, candidate.conversation, ConversationKind.InGroup(candidate.id), at)
        _ <- GroupTable.create(c, candidate, source.id, deadline, GameRules.groupMinMembers, at)
        _ <- members.traverse_(id => GroupMemberTable.join(c, candidate.id, id, at))
        duplicate <- GroupMemberTable.join(c, candidate.id, source.creator, deadline)
        _ = assert(!duplicate)
        _ <- GroupTable.activate(c, candidate.id).whenA(activate)
      yield if activate then candidate.copy(phase = GroupPhase.Active) else candidate
    }

  private def friendship(x: Actor, y: Actor)(using Transactions): IO[Unit] =
    table { c =>
      val conversation = chat
      val me = x.account.id
      val to = y.account.id
      for
        at <- clock
        _ <- ConversationTable.create(c, conversation, ConversationKind.Direct, at)
        _ <- FriendshipTable.befriend(c, me, to, conversation, at, at.plusSeconds(3600))
        promoted <- FriendshipTable.promote(c, me, to, at)
      yield assert(promoted)
    }

  private def tail(id: ConversationId, n: Long)(using Transactions): IO[Unit] =
    table(c => MessageTable.tail(c, id)).map(seq => assertEquals(seq, valid(MessageSeq.parse(n))))

  private def access(group: Group, actor: Actor, mode: AccessMode, expected: Boolean)(
    using Transactions
  ): IO[Unit] =
    table(c => GroupTable.allowed(c, actor.account.id, group.conversation, mode))
      .map(found => assertEquals(found, Option.when(expected)(group.id)))

  test("并发发起只生成一轮表决，最后一人答复前群聊不可用") {
    scenario {
      val tx = summon[Transactions]
      for
        users <- people("ballot", 4)
        source <- circle(users)
        save = SaveAsGroupMessage(users(0), source.id, name)
        attempts <- List.fill(2)(tx.run(save)).parSequence
        _ = assertEquals(attempts.flatMap(_.left.toOption),
          List(CommandError.Conflict(ConflictReason.VotePending)))
        candidate = attempts.flatMap(_.toOption).head
        _ <- tail(source.conversation, 1)
        _ <- access(candidate, users(0), AccessMode.Read, false)
        registered <- table(c => GroupTable.forMember(c, source.creator))
        _ = assertEquals(registered, List(candidate))
        audience <- table(c => GroupTable.audience(c, candidate.conversation))
        _ = assert(audience.isEmpty)
        first <- call(RespondGroupMessage(users(1), candidate.id, true))
        second <- call(RespondGroupMessage(users(2), candidate.id, true))
        _ = assertEquals(second.phase, first.phase)
        _ = assertEquals(second.members, users.take(3).map(_.account.id).toList)
        _ <- call(ResolveGroupVoteMessage(candidate.id))
        _ <- access(candidate, users(1), AccessMode.Write, false)
        _ <- tail(candidate.conversation, 0)
        active <- call(RespondGroupMessage(users(3), candidate.id, false))
        _ = assertEquals(active.phase, GroupPhase.Active)
        _ <- call(ResolveGroupVoteMessage(candidate.id))
        _ <- access(active, users(0), AccessMode.Write, true)
        _ <- access(active, users(3), AccessMode.Read, false)
        _ <- tail(active.conversation, 1)
        _ <- tail(source.conversation, 2)
        repeated <- tx.run(RespondGroupMessage(users(3), candidate.id, true))
        _ = assertEquals(repeated, Left(CommandError.NotFound("invitation")))
        remaining <- table(c => InvitationTable.pendingGroup(c, candidate.id))
      yield assert(remaining.isEmpty)
    }
  }

  test("退出圈后创建者失去管理权，屏蔽的候选人不会收到票") {
    scenario {
      val tx = summon[Transactions]
      for
        users <- people("manage", 3)
        source <- circle(users)
        agent <- tx.run(SaveAsGroupMessage(users(0).copy(via = ActorKind.Agent), source.id, name))
        _ = assertEquals(agent, Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
        now <- clock
        _ <- table(c => BlockTable.block(c, source.creator, users(1).account.id, now))
        _ <- table(c => BlockTable.block(c, users(2).account.id, source.creator, now))
        ended <- call(SaveAsGroupMessage(users(0), source.id, name))
        _ = assertEquals(ended.phase, GroupPhase.Dissolved)
        _ = assert(ended.members.isEmpty)
        _ <- tail(source.conversation, 2)
        _ <- table(c => CircleMemberTable.removeMember(c, source.id, source.creator))
        denied <- tx.run(SaveAsGroupMessage(users(0), source.id, name))
        _ = assertEquals(denied, Left(CommandError.Forbidden(ForbiddenReason.NotCreator)))
        _ <- tail(source.conversation, 2)
        exists <- table(c => ConversationTable.exists(c, ended.conversation))
      yield assert(!exists)
    }
  }

  test("仅已送达票可回应，补位沿用当前实例容量和本轮统一期限") {
    scenario {
      val tx = summon[Transactions]
      for
        users <- people("waiting", 3)
        firstCircle <- circle(users)
        secondCircle <- circle(users)
        thirdCircle <- circle(users)
        owner = users(0)
        me = users(1).account.id
        first <- call(SaveAsGroupMessage(owner, firstCircle.id, name))
        second <- call(SaveAsGroupMessage(owner, secondCircle.id, name))
        third <- call(SaveAsGroupMessage(owner, thirdCircle.id, name))
        queued <- tx.run(RespondGroupMessage(users(1), second.id, true))
        _ = assertEquals(queued, Left(CommandError.NotFound("invitation")))
        _ <- call(RespondGroupMessage(users(1), first.id, false))
        delivered <- table(c => InvitationTable.deliveredGroupRecipients(c, second.id))
        waiting <- table(c => InvitationTable.deliveredGroupRecipients(c, third.id))
        _ = assert(delivered.contains(me) && !waiting.contains(me))
        pending <- table(c => InvitationTable.pendingGroup(c, second.id))
        _ = second.phase match
          case GroupPhase.Voting(deadline, _) =>
            assert(pending.exists(i => i.to == me && i.expiresAt.contains(deadline)))
          case _ => fail("尚有排队票时不应结算")
        accepted <- call(RespondGroupMessage(users(1), second.id, true))
      yield assert(accepted.members.contains(me))
    }
  }

  test("排队票计入未答，截止整点归档，重复扫描只写一次公告") {
    scenario {
      val tx = summon[Transactions]
      for
        users <- people("expiry", 4)
        source <- circle(users)
        now <- clock
        deadline = now.plusSeconds(-1)
        vote <- seedGroup(source, users.take(3), deadline, activate = false)
        invite = Invitation(source.creator, users(3).account.id, InvitationSubject.ToGroup(vote.id), Some(deadline))
        _ <- table(c => InvitationTable.enqueue(c, invite))
        early <- table(c => GroupTable.due(c, deadline.plusMillis(-1)))
        _ = assert(!early.contains(vote.id))
        due <- table(c => GroupTable.due(c, deadline))
        _ = assert(due.contains(vote.id))
        late <- tx.run(RespondGroupMessage(users(3), vote.id, true))
        _ = assertEquals(late, Left(CommandError.Conflict(ConflictReason.VoteExpired)))
        _ <- List.fill(2)(call(ResolveGroupVoteMessage(vote.id))).parSequence
        found <- table(c => GroupTable.get(c, vote.id))
        _ = assertEquals(found, Some(vote.copy(phase = GroupPhase.Active)))
        missed <- table(c => MissedRequestTable.forMember(c, invite.to, deadline.plusSeconds(-1)))
        _ = assertEquals(missed, List(invite -> deadline))
        _ <- tail(source.conversation, 1)
        _ <- tail(vote.conversation, 1)
        completed <- table(c => GroupTable.due(c, now))
      yield assert(!completed.contains(vote.id))
    }
  }

  test("少于三票时删除候选群及会话，原圈可以重新发起") {
    scenario {
      for
        users <- people("lowvote", 3)
        source <- circle(users)
        deadline <- clock
        vote <- seedGroup(source, users.take(2), deadline, activate = false)
        request = Invitation(source.creator, users(2).account.id, InvitationSubject.ToGroup(vote.id), Some(deadline))
        _ <- table(c => InvitationTable.enqueue(c, request))
        _ <- table(c => InvitationTable.admit(c, request.to, 20, deadline))
        _ <- call(ResolveGroupVoteMessage(vote.id))
        _ <- call(ResolveGroupVoteMessage(vote.id))
        group <- table(c => GroupTable.get(c, vote.id))
        chatExists <- table(c => ConversationTable.exists(c, vote.conversation))
        _ = assert(group.isEmpty && !chatExists)
        _ <- tail(source.conversation, 1)
        next <- call(SaveAsGroupMessage(users.head, source.id, name))
        _ = assert(next.id != vote.id)
        _ <- tail(source.conversation, 2)
      yield ()
    }
  }

  test("外层事务拒绝提交时恢复最后一票，撤销激活状态和两条公告") {
    scenario {
      val tx = summon[Transactions]
      for
        users <- people("rollback", 3)
        source <- circle(users)
        vote <- call(SaveAsGroupMessage(users(0), source.id, name))
        before <- call(RespondGroupMessage(users(1), vote.id, true))
        last = RespondGroupMessage(users(2), vote.id, true)
        cancel = CommandError.Conflict(ConflictReason.StaleWorld)
        result <- tx.run[Unit](new APIMessage[Either[CommandError, Unit]]:
          override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
            last.plan(connection).map(_.flatMap { done =>
              assertEquals(done.phase, GroupPhase.Active)
              Left(cancel)
            })
        )
        _ = assertEquals(result, Left(cancel))
        current <- table(c => GroupTable.get(c, vote.id))
        _ = assertEquals(current, Some(before))
        pending <- table(c => InvitationTable.deliveredGroupRecipients(c, vote.id))
        _ = assertEquals(pending, Set(users(2).account.id))
        _ <- tail(source.conversation, 1)
        _ <- tail(vote.conversation, 0)
        retried <- call(last)
        _ = assertEquals(retried.phase, GroupPhase.Active)
        _ <- tail(source.conversation, 2)
        _ <- tail(vote.conversation, 1)
      yield ()
    }
  }

  test("名额争用在群锁内复核，资格消失仍可拒绝") {
    scenario {
      val tx = summon[Transactions]
      for
        users <- people("capacity", 52)
        owner = users.head
        source <- circle(users.take(4))
        now <- clock
        group <- seedGroup(source, users.take(49), now, activate = true)
        _ <- users.drop(49).traverse_(actor => friendship(owner, actor))
        invalid <- tx.run(InviteGroupMessage(users(1), group.id, users.last.account.id))
        _ = assertEquals(invalid, Left(CommandError.Forbidden(ForbiddenReason.GroupOwnerRequired)))
        _ <- users.drop(49).traverse_(actor => call(InviteGroupMessage(owner, group.id, actor.account.id)))
        _ <- table(c => FriendshipTable.remove(c, owner.account.id, users.last.account.id))
        denied <- tx.run(RespondGroupMessage(users.last, group.id, true))
        _ = assertEquals(denied, Left(CommandError.Forbidden(ForbiddenReason.PermanentFriendRequired)))
        _ <- call(RespondGroupMessage(users.last, group.id, false))
        responses <- users.slice(49, 51).toList.parTraverse(user =>
          tx.run(RespondGroupMessage(user, group.id, true)))
        _ = assertEquals(responses.flatMap(_.left.toOption), List(CommandError.Conflict(ConflictReason.GroupFull)))
        _ = assertEquals(responses.flatMap(_.toOption).map(_.members.size), List(50))
        pending <- table(c => InvitationTable.pendingGroup(c, group.id))
        _ = assertEquals(pending.size, 1)
        _ <- call(LeaveGroupMessage(owner, group.id))
        current <- table(c => GroupTable.get(c, group.id))
        _ = assert(current.exists(g => g.members.size == 49 && g.owner == users(1).account.id))
        left <- table(c => InvitationTable.pendingGroup(c, group.id))
      yield assert(left.isEmpty)
    }
  }

  test("同毫秒入群者按序继任，解散后各自保留历史，最后一人退出才删除会话") {
    scenario {
      val tx = summon[Transactions]
      for
        users <- people("archive", 4)
        source <- circle(users)
        now <- clock
        group <- seedGroup(source, users, now, activate = true)
        _ <- call(LeaveGroupMessage(users(0), group.id))
        three <- table(c => GroupTable.get(c, group.id))
        _ = assert(three.exists(g => g.owner == users(1).account.id && g.phase == GroupPhase.Active))
        _ <- call(LeaveGroupMessage(users(3), group.id))
        two <- table(c => GroupTable.get(c, group.id))
        _ = assert(two.exists(g => g.phase == GroupPhase.Dissolved && g.members.size == 2))
        _ <- access(group, users(1), AccessMode.Read, true)
        _ <- access(group, users(1), AccessMode.Write, false)
        _ <- access(group, users(3), AccessMode.Read, false)
        active <- table(c => GroupTable.isActiveChat(c, group.conversation))
        _ = assert(!active)
        audience <- table(c => GroupTable.audience(c, group.conversation))
        _ = assertEquals(audience.toSet, Set(users(1).account.id, users(2).account.id))
        _ <- call(LeaveGroupMessage(users(1), group.id))
        _ <- access(group, users(1), AccessMode.Read, false)
        _ <- access(group, users(2), AccessMode.Read, true)
        repeated <- tx.run(LeaveGroupMessage(users(1), group.id))
        _ = assertEquals(repeated, Left(CommandError.Forbidden(ForbiddenReason.NotMember)))
        _ <- tail(group.conversation, 1)
        _ <- call(LeaveGroupMessage(users(2), group.id))
        exists <- table(c => ConversationTable.exists(c, group.conversation))
        gone <- table(c => GroupTable.get(c, group.id))
      yield assert(!exists && gone.isEmpty)
    }
  }
