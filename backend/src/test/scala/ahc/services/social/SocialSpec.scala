package ahc.services.social

import ahc.services.agent.api.AgentApi
import ahc.infrastructure.{ApiRouter, Auth, TestDatabase}
import ahc.services.chat.api.{ChatApi, ConversationAccess, ConversationCategory}
import ahc.services.chat.objects.*
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Account, Actor, ActorKind, SessionSecret}
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.social.api.{SocialApi, SocialEvents}
import ahc.services.social.objects.*
import ahc.services.social.objects.InvitationSubject.{Acquaint, Promote}
import ahc.services.social.objects.SocialTypes.{CircleId, GroupId}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.CommandError
import ahc.shared.SharedTypes.{IdempotencyKey, Mp, Timestamp}
import cats.effect.{IO, Ref}
import cats.effect.std.CyclicBarrier
import cats.syntax.all.*
import doobie.Update
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.parser.decode
import io.circe.syntax.*
import munit.CatsEffectSuite
import org.http4s.{Header, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString

import java.time.Instant
import java.util.UUID

private[social] final class SocialTestWorld(
    val positions: Ref[IO, List[AvatarView]], val balances: Ref[IO, Map[AccountId, Mp]]
) extends WorldApi:
  export WorldApi.m0Placeholder.{repel, checkSocial}
  export WorldApi.m0Placeholder.{info, enter, leave, walk, takeCorrection, teleport, snapshotAll}
  export WorldApi.m0Placeholder.{delegation, setDelegation, agentSeen, agentLastSeen}
  export WorldApi.m0Placeholder.{moveTo, advance, bodyMode, setBody, bodyNotices, bodyCircle, circleDestination}
  private val openGrid = WalkGrid.from(100, 75, Vector.fill(7500)(Terrain.Grass)).toOption.get
  def visible(from: Tile): Set[Tile] = Vision.visible(openGrid, from, GameRules.default.visionRadius)
  def avatars: IO[List[AvatarView]] = positions.get
  def balance(id: AccountId): IO[Mp] = balances.get.map(_.getOrElse(id, GameRules.default.mpMax))
  def selfStatus(id: AccountId): IO[Option[SelfStatus]] =
    (avatars, balance(id)).mapN((views, mp) => views.find(_.accountId == id).map(SelfStatus(_, mp, None, None)))
  def spend(id: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]] =
    avatars.flatMap(_.find(_.accountId == id) match
      case None => IO.pure(Left(CommandError.Conflict("notInWorld")))
      case Some(view) => balances.modify { current =>
        Vitals.spend(current.getOrElse(id, GameRules.default.mpMax), cost) match
          case Left(error) => (current, Left(error))
          case Right(mp) => (current.updated(id, mp), Right(SelfStatus(view, mp, None, None)))
      }
    )

class SocialSpec extends CatsEffectSuite:
  private val start = Timestamp.fromInstant(Instant.parse("2026-01-01T00:00:00Z"))
  private val day = 24L * 60 * 60
  private val forbidden = CommandError.Forbidden("conversation")
  private val db = ResourceSuiteLocalFixture("isolated social database", TestDatabase.isolated)
  override def munitFixtures = List(db)

  private def player(name: String): Actor =
    val email = Email.parse(s"$name@example.invalid").fold(s => fail(s), identity)
    val handle = Handle.parse(name).fold(s => fail(s), identity)
    Actor(Account(AccountId(UUID.randomUUID()), email, handle), ActorKind.Human)

  private def key(): IdempotencyKey = IdempotencyKey(UUID.randomUUID())
  private def body(text: String): MessageBody = MessageBody.parse(text).fold(s => fail(s), identity)
  private def ok[A](r: Either[CommandError, A]): A = r.fold(e => fail(s"unexpected $e"), identity)
  private def avatar(who: Actor, x: Int): AvatarView = AvatarView(who.account.id, Tile(x, 0), Facing.S, Controller.Human)

  private case class Scene(a: Actor, b: Actor, c: Actor, time: Ref[IO, Timestamp],
      positions: Ref[IO, List[AvatarView]], world: SocialTestWorld, social: SocialApi, chat: ChatApi):
    def invite(from: Actor, to: Actor, k: IdempotencyKey = key()) =
      social.acquaint(from, AcquaintRequest(to.account.id, k))
    def respond(to: Actor, from: Actor, subject: InvitationSubject = Acquaint, accept: Boolean = true) =
      social.respond(to, RespondRequest(from.account.id, subject, accept))
    def befriend(from: Actor, to: Actor): IO[ConversationId] =
      invite(from, to).map(ok) *> respond(to, from).map(r => ok(r).friends.find(_.other == from.account.id).get.conversation)
    def send(from: Actor, room: ConversationId, text: String) =
      chat.send(from, SendRequest(room, body(text), key()))
    def sendMany(from: Actor, room: ConversationId, n: Int): IO[Unit] =
      (1 to n).toList.traverse_(i => send(from, room, s"message $i").map(ok))
    def history(who: Actor, room: ConversationId) = chat.history(who, room, None, 50)

  private def scene(label: String, events: SocialEvents = SocialEvents.noop): IO[Scene] =
    val a = player(s"${label}_a")
    val b = player(s"${label}_b")
    val c = player(s"${label}_c")
    for
      _ <- List(a, b, c).traverse_ { actor =>
        val account = actor.account
        sql"""INSERT INTO accounts(id,email,handle,password_hash,created_at)
              VALUES (${account.id.value}, ${account.email.value}, ${account.handle.value}, 'unused', now())""".update.run
      }.transact(db())
      time <- Ref.of[IO, Timestamp](start)
      positions <- Ref.of[IO, List[AvatarView]](List(avatar(a, 0), avatar(b, 3), avatar(c, 2)))
      balances <- Ref.of[IO, Map[AccountId, Mp]](Map.empty)
      world = new SocialTestWorld(positions, balances)
      // Both facades use the real tables and clock. Social needs only the two internal chat operations.
      internalChat = ChatApi.live(db(), ConversationAccess.denyAll, time.get)
      social <- SocialApi.live(db(), internalChat, world, time.get, events)
      chat = ChatApi.live(db(), social.access, time.get)
    yield Scene(a, b, c, time, positions, world, social, chat)

  test("S1 acquaintance at distance 3.9 creates a shared temporary friendship and first system message") {
    for
      s <- scene("s01")
      invite <- s.invite(s.a, s.b).map(ok)
      before <- s.social.relations(s.b)
      accepted <- s.respond(s.b, s.a).map(ok)
      after <- s.social.relations(s.a)
      room = accepted.friends.head.conversation
      history <- s.history(s.a, room).map(ok)
    yield
      val tier = FriendTier.Temporary(start.plusSeconds(day))
      assertEquals(invite, Invitation(s.a.account.id, s.b.account.id, Acquaint, Some(start.plusSeconds(600))))
      assertEquals(before.incoming, List(invite))
      assertEquals(accepted.friends, List(Friendship(s.a.account.id, room, tier, Some(PromoteProgress(0, 0, 3)))))
      assertEquals(after.friends, List(Friendship(s.b.account.id, room, tier, Some(PromoteProgress(0, 0, 3)))))
      assert(accepted.incoming.isEmpty && after.outgoing.isEmpty)
      assert(after.circles.isEmpty && after.groups.isEmpty)
      assertEquals(history.map(m => (m.seq.value, m.author, m.body.value)),
        List((1L, Author.System, s"${s.a.account.handle.value} 与 ${s.b.account.handle.value} 成为临时好友")))
  }

  test("S1b M6.2 an acquaintance opening line becomes the first private message once accepted; a refusal drops it") {
    for
      s <- scene("s1b")
      // 用和生产一样的装配：社交模块发开场白要经过真实的会话权限。
      pair <- ahc.Main.chatAndSocial(db(), s.world)
      (chat, social) = pair
      _ <- social.acquaint(s.a, AcquaintRequest(s.b.account.id, key(), Some(body("你好，我也喜欢攀岩")))).map(ok)
      again <- social.acquaint(s.a, AcquaintRequest(s.b.account.id, key(), Some(body("重复的开场白")))).map(ok)
      accepted <- social.respond(s.b, RespondRequest(s.a.account.id, Acquaint, true)).map(ok)
      room = accepted.friends.find(_.other == s.a.account.id).get.conversation
      lines <- chat.history(s.b, room, None, 50).map(ok)
      _ <- social.acquaint(s.c, AcquaintRequest(s.b.account.id, key(), Some(body("被拒绝的开场白")))).map(ok)
      _ <- social.respond(s.b, RespondRequest(s.c.account.id, Acquaint, false)).map(ok)
      // 反方向重新认识：被拒那句开场白不能在这时冒出来。
      _ <- social.acquaint(s.b, AcquaintRequest(s.c.account.id, key())).map(ok)
      second <- social.respond(s.c, RespondRequest(s.b.account.id, Acquaint, true)).map(ok)
      other = second.friends.find(_.other == s.b.account.id).get.conversation
      otherLines <- chat.history(s.b, other, None, 50).map(ok)
    yield
      val players = lines.collect { case m if m.author != Author.System => (m.author, m.body.value) }
      // 重复搭话返回同一份邀请，后一句开场白覆盖前一句，只送达一次。
      assertEquals(players, List((Author.Player(s.a.account.id, ActorKind.Human), "重复的开场白")))
      assertEquals(again.from, s.a.account.id)
      assert(otherLines.forall(_.author == Author.System), "a refused invitation must not leave its opening behind")
  }
  test("S2 rejects distance 4.1, either offline actor, and self; exactly four is in range") {
    for
      s <- scene("s02")
      _ <- s.positions.set(List(avatar(s.a, 0), avatar(s.b, 5)))
      far <- s.invite(s.a, s.b)
      _ <- s.positions.set(List(avatar(s.b, 1)))
      missingSender <- s.invite(s.a, s.b)
      _ <- s.positions.set(List(avatar(s.a, 0)))
      missingTarget <- s.invite(s.a, s.b)
      self <- s.invite(s.a, s.a)
      _ <- s.positions.set(List(avatar(s.a, 0), avatar(s.b, 4)))
      edge <- s.invite(s.a, s.b)
    yield
      assertEquals(far.swap.toOption, Some(CommandError.OutOfRange(4.0)))
      assertEquals(missingSender.swap.toOption, Some(CommandError.Conflict("notInWorld")))
      assertEquals(missingTarget.swap.toOption, Some(CommandError.Conflict("notInWorld")))
      assert(self.swap.toOption.exists { case CommandError.Invalid(_, _) => true; case _ => false })
      assert(edge.isRight)
  }

  test("S3 same key replays invitation; a different key returns the pending invitation until it expires") {
    val k = key()
    for
      s <- scene("s03")
      original <- s.invite(s.a, s.b, k).map(ok)
      _ <- s.time.set(start.plusSeconds(1))
      replay <- s.invite(s.a, s.b, k).map(ok)
      pending <- s.invite(s.a, s.b)
      _ <- s.time.set(start.plusSeconds(601))
      fresh <- s.invite(s.a, s.b).map(ok)
      receives <- s.social.relations(s.b)
    yield
      assertEquals(replay, original)
      // M6.2：同一账号（人或 Agent）重复搭话返回已有的那份邀请，不报错。
      assertEquals(pending, Right(original))
      assertEquals(fresh.expiresAt, Some(start.plusSeconds(1201)))
      assertEquals(receives.incoming, List(fresh))
  }

  test("S4 expired invitation cannot be accepted; declining a fresh invitation closes it") {
    for
      s <- scene("s04")
      _ <- s.invite(s.a, s.b).map(ok)
      _ <- s.time.set(start.plusSeconds(601))
      expired <- s.respond(s.b, s.a)
      _ <- s.invite(s.a, s.b).map(ok)
      declined <- s.respond(s.b, s.a, accept = false).map(ok)
      again <- s.respond(s.b, s.a)
    yield
      assertEquals(expired.swap.toOption, Some(CommandError.NotFound("invitation")))
      assert(declined.incoming.isEmpty && declined.friends.isEmpty)
      assertEquals(again.swap.toOption, Some(CommandError.NotFound("invitation")))
  }

  test("S5 player message renews from sentAt; system message does not renew temporary friendship") {
    for
      s <- scene("s05")
      room <- s.befriend(s.a, s.b)
      sentAt = start.plusSeconds(10 * 3600)
      _ <- s.time.set(sentAt)
      sent <- s.send(s.a, room, "hello").map(ok)
      after <- s.social.relations(s.b)
      _ <- s.time.set(sentAt.plusSeconds(3600))
      _ <- s.chat.postSystem(room, body("system note"))
      later <- s.social.relations(s.a)
    yield
      assertEquals(sent.sentAt, sentAt)
      assertEquals(after.friends.map(_.tier), List(FriendTier.Temporary(sentAt.plusSeconds(day))))
      assertEquals(later.friends.map(_.tier), after.friends.map(_.tier))
  }

  test("S6 expired temporary friends retain read access, lose write access and reuse history on renewal") {
    for
      s <- scene("s06")
      room <- s.befriend(s.a, s.b)
      duplicate <- s.invite(s.a, s.b)
      _ <- s.time.set(start.plusSeconds(day + 1))
      relations <- s.social.relations(s.a)
      before <- s.history(s.b, room).map(ok)
      denied <- s.send(s.a, room, "expired")
      renewed <- s.befriend(s.b, s.a)
      after <- s.history(s.a, renewed).map(ok)
      sent <- s.send(s.b, renewed, "again").map(ok)
    yield
      assertEquals(duplicate.swap.toOption, Some(CommandError.Conflict("alreadyFriends")))
      assert(relations.friends.isEmpty)
      assertEquals(before.map(_.seq.value), List(1L))
      assertEquals(denied.swap.toOption, Some(forbidden))
      assertEquals(renewed, room)
      assertEquals(after.reverse.head, before.head)
      assertEquals(sent.seq.value, 3L)
  }

  test("S7 promotion requires a temporary friend, mutual confirmation, and posts a permanent system message") {
    for
      s <- scene("s07")
      noFriend <- s.social.promote(s.a, PromoteRequest(s.b.account.id))
      room <- s.befriend(s.a, s.b)
      _ <- List(s.a, s.b).traverse_(s.sendMany(_, room, 3))
      _ <- s.social.promote(s.a, PromoteRequest(s.b.account.id)).map(ok)
      upgraded <- s.respond(s.b, s.a, Promote).map(ok)
      a <- s.social.relations(s.a)
      msgs <- s.history(s.a, room).map(ok)
      twice <- s.social.promote(s.a, PromoteRequest(s.b.account.id))
    yield
      assertEquals(noFriend.swap.toOption, Some(CommandError.Conflict("notTemporaryFriend")))
      assertEquals(twice.swap.toOption, Some(CommandError.Conflict("notTemporaryFriend")))
      assertEquals(a.friends, List(Friendship(s.b.account.id, room, FriendTier.Permanent, None)))
      assertEquals(upgraded.friends, List(Friendship(s.a.account.id, room, FriendTier.Permanent, None)))
      assertEquals(msgs.head.author, Author.System)
      assertEquals(msgs.head.body.value, s"${s.a.account.handle.value} 与 ${s.b.account.handle.value} 成为永久好友")
  }

  test("057 A2 counts player messages only in this DM, requires three each and reserves promotion for humans") {
    for
      s <- scene("progress057")
      room <- s.befriend(s.a, s.b)
      otherRoom <- s.befriend(s.a, s.c)
      _ <- s.sendMany(s.a, otherRoom, 4)
      _ <- s.sendMany(s.a, room, 2)
      _ <- s.sendMany(s.b.copy(via = ActorKind.Agent), room, 3)
      mine <- s.social.relations(s.a)
      theirs <- s.social.relations(s.b)
      premature <- s.social.promote(s.b, PromoteRequest(s.a.account.id))
      _ <- s.sendMany(s.a.copy(via = ActorKind.Agent), room, 1)
      denied <- s.social.promote(s.a.copy(via = ActorKind.Agent), PromoteRequest(s.b.account.id))
      invite <- s.social.promote(s.a, PromoteRequest(s.b.account.id)).map(ok)
      agentAnswers <- List(true, false).traverse(s.respond(s.b.copy(via = ActorKind.Agent), s.a, Promote, _))
      inbox <- s.social.requests(s.b)
      permanent <- s.respond(s.b, s.a, Promote).map(ok)
      _ <- s.time.update(_.plusSeconds(day))
      expired <- s.social.relations(s.c)
    yield
      assertEquals(mine.friends.find(_.other == s.b.account.id).flatMap(_.progress), Some(PromoteProgress(2, 3, 3)))
      assertEquals(theirs.friends.head.progress, Some(PromoteProgress(3, 2, 3)))
      assertEquals(premature, Left(CommandError.Conflict("notEligible")))
      assertEquals(denied, Left(CommandError.Forbidden("humanOnly")))
      assert(agentAnswers.forall(_ == Left(CommandError.Forbidden("humanOnly"))))
      assertEquals(inbox.pending, List(invite))
      assertEquals(invite.expiresAt, Some(start.plusSeconds(600)))
      assertEquals(permanent.friends.head, Friendship(s.a.account.id, room, FriendTier.Permanent, None))
      assert(expired.friends.isEmpty)
  }

  test("S7 either participant at the permanent friend limit precludes a promotion invitation") {
    for
      s <- scene("s07limit")
      room <- s.befriend(s.a, s.b)
      _ <- List(s.a, s.b).traverse_(s.sendMany(_, room, 3))
      // Populate 200 separate valid friendships without issuing 200 unrelated invitations.
      peers = (1 to 200).toList.map(i => (UUID.randomUUID(), s"limit_user_$i", UUID.randomUUID()))
      _ <- (for
        _ <- Update[(UUID, String, String)]("INSERT INTO accounts(id,email,handle,password_hash,created_at) VALUES (?,?,?,'test',now())")
          .updateMany(peers.map((id, handle, _) => (id, s"$handle@example.invalid", handle)))
        _ <- Update[UUID]("INSERT INTO conversations(id,kind,created_at) VALUES (?,'direct',now())").updateMany(peers.map(_._3))
        _ <- Update[(UUID, UUID, UUID, UUID, UUID)](
          "INSERT INTO friendships(a,b,conversation_id,tier,created_at) VALUES (least(?,?), greatest(?,?), ?, 'permanent', now())"
        ).updateMany(peers.map((id, _, room) => (id, s.a.account.id.value, id, s.a.account.id.value, room)))
      yield ()).transact(db())
      atLimit <- s.social.promote(s.a, PromoteRequest(s.b.account.id))
      targetAtLimit <- s.social.promote(s.b, PromoteRequest(s.a.account.id))
    yield
      assertEquals(atLimit.swap.toOption, Some(CommandError.Conflict("friendLimit")))
      assertEquals(targetAtLimit.swap.toOption, Some(CommandError.Conflict("friendLimit")))
  }

  test("S8 removal revokes both participants' read and write access and retains stored history") {
    for
      s <- scene("s08")
      room <- s.befriend(s.a, s.b)
      _ <- s.social.remove(s.a, OtherRequest(s.b.account.id)).map(ok)
      _ <- List(s.a, s.b).traverse_ { actor =>
        for
          relations <- s.social.relations(actor)
          read <- s.history(actor, room)
          write <- s.send(actor, room, "removed")
        yield
          assert(relations.friends.isEmpty)
          assertEquals(read.swap.toOption, Some(forbidden))
          assertEquals(write.swap.toOption, Some(forbidden))
      }
      stored <- sql"SELECT count(*) FROM messages WHERE conversation_id = ${room.value}".query[Long].unique.transact(db())
    yield assertEquals(stored, 1L)
  }

  test("S9 blocking removes friendship and pending invitations; unblocking enables a fresh acquaintance") {
    for
      s <- scene("s09")
      room <- s.befriend(s.a, s.b)
      _ <- List(s.a, s.b).traverse_(s.sendMany(_, room, 3))
      _ <- s.social.promote(s.a, PromoteRequest(s.b.account.id)).map(ok)
      _ <- s.social.block(s.b, OtherRequest(s.a.account.id)).map(ok)
      relationsA <- s.social.relations(s.a)
      relationsB <- s.social.relations(s.b)
      incoming <- s.invite(s.a, s.b)
      outgoing <- s.invite(s.b, s.a)
      read <- s.history(s.b, room)
      write <- s.send(s.a, room, "blocked")
      _ <- s.social.unblock(s.b, OtherRequest(s.a.account.id)).map(ok)
      unblocked <- s.social.relations(s.b)
      canInvite <- s.invite(s.a, s.b)
    yield
      assert(relationsA.outgoing.isEmpty && relationsB.incoming.isEmpty)
      assert(relationsA.friends.isEmpty && relationsB.friends.isEmpty)
      assertEquals(relationsB.blocked, List(s.a.account.id))
      assertEquals(incoming.swap.toOption, Some(CommandError.Forbidden("blocked")))
      assertEquals(outgoing.swap.toOption, Some(CommandError.Forbidden("blocked")))
      assertEquals(read.swap.toOption, Some(forbidden))
      assertEquals(write.swap.toOption, Some(forbidden))
      assert(unblocked.blocked.isEmpty && unblocked.friends.isEmpty)
      assert(canInvite.isRight)
  }

  test("S10 inbox orders direct chats by latest message, including own messages in unread counts") {
    for
      s <- scene("s10")
      ab <- s.befriend(s.a, s.b)
      ac <- s.befriend(s.a, s.c)
      _ <- s.time.set(start.plusSeconds(10))
      fromB <- s.send(s.b, ab, "from b").map(ok)
      _ <- s.chat.markRead(s.a, ReadRequest(ab, MessageSeq(1))).map(ok)
      _ <- s.time.set(start.plusSeconds(20))
      _ <- s.send(s.c, ac, "from c").map(ok)
      fromA <- s.send(s.a, ac, "own message").map(ok)
      inbox <- s.chat.inbox(s.a)
    yield assertEquals(inbox, List(InboxEntry(ac, ConversationKind.Direct, 3, Some(fromA)),
      InboxEntry(ab, ConversationKind.Direct, 1, Some(fromB))))
  }

  test("S11 third party cannot read or discover a direct chat; circle and group access is closed") {
    for
      s <- scene("s11")
      room <- s.befriend(s.a, s.b)
      read <- s.history(s.c, room)
      inbox <- s.chat.inbox(s.c)
      _ <- List(ConversationCategory.Circle, ConversationCategory.Group).traverse_ { kind =>
        for
          other <- s.chat.createConversation(kind)
          deniedRead <- s.history(s.a, other)
          deniedWrite <- s.send(s.a, other, "closed")
        yield
          assertEquals(deniedRead.swap.toOption, Some(forbidden))
          assertEquals(deniedWrite.swap.toOption, Some(forbidden))
      }
      invalid <- List(InvitationSubject.ToCircle(CircleId(UUID.randomUUID())), InvitationSubject.ToGroup(GroupId(UUID.randomUUID())))
        .traverse(subject => s.respond(s.b, s.a, subject))
    yield
      assertEquals(read.swap.toOption, Some(forbidden))
      assert(inbox.isEmpty)
      invalid.foreach(r => assert(r.swap.toOption.exists { case CommandError.Invalid("subject", _) => true; case _ => false }))
  }

  test("S12 simultaneous opposite invitations and accepts produce one friendship, one room and no orphan") {
    for
      s <- scene("s12")
      before <- sql"SELECT count(*) FROM conversations".query[Long].unique.transact(db())
      inviteGate <- CyclicBarrier[IO](2)
      _ <- List((s.a, s.b), (s.b, s.a)).parTraverse_((x, y) => inviteGate.await *> s.invite(x, y).map(ok))
      acceptGate <- CyclicBarrier[IO](2)
      replies <- List((s.a, s.b), (s.b, s.a)).parTraverse((x, y) => acceptGate.await *> s.respond(x, y))
      after <- sql"SELECT count(*) FROM conversations".query[Long].unique.transact(db())
      a <- s.social.relations(s.a)
      b <- s.social.relations(s.b)
      history <- s.history(s.a, a.friends.head.conversation).map(ok)
      pending <- sql"""SELECT count(*) FROM invitations WHERE
        (from_id = ${s.a.account.id.value} AND to_id = ${s.b.account.id.value}) OR
        (from_id = ${s.b.account.id.value} AND to_id = ${s.a.account.id.value})""".query[Long].unique.transact(db())
    yield
      assertEquals(replies.count(_.isRight), 0)
      assertEquals(replies.flatMap(_.swap.toOption), List.fill(2)(CommandError.NotFound("invitation")))
      assertEquals(after - before, 1L)
      assertEquals(a.friends.map(_.other), List(s.b.account.id))
      assertEquals(b.friends.map(_.other), List(s.a.account.id))
      assertEquals(a.friends.map(_.conversation), b.friends.map(_.conversation))
      assertEquals(history.map(_.author), List(Author.System))
      assertEquals(pending, 0L)
  }

  test("056 A2 pending cap, FIFO promotion starts the clock, missed visibility, dismissal and seven-day retention") {
    for
      s <- scene("inbox056")
      people = (1 to 22).toList.map(i => player(s"inbox056_$i"))
      _ <- people.traverse_(p => sql"""INSERT INTO accounts(id,email,handle,password_hash,created_at)
        VALUES (${p.account.id.value},${p.account.email.value},${p.account.handle.value},'unused',now())""".update.run).transact(db())
      _ <- s.positions.update(_ ++ people.map(avatar(_, 1)))
      _ <- people.traverse_(p => s.invite(p, s.a).map(ok))
      full <- s.social.requests(s.a)
      _ <- s.time.set(start.plusSeconds(590))
      _ <- s.respond(s.a, people.head, accept = false).map(ok)
      partial <- s.social.requests(s.a)
      _ <- s.time.set(start.plusSeconds(600))
      expired <- s.social.requests(s.a)
      _ <- s.positions.update(_.filterNot(_.accountId == people(1).account.id))
      hidden <- s.social.requests(s.a)
      _ <- s.social.dismissMissed(s.a, DismissMissedRequest(people(1).account.id, Acquaint))
      dismissed <- s.social.requests(s.a)
      _ <- s.time.set(start.plusSeconds(600 + 7 * day)) *> s.social.sweepCircles
      kept <- s.social.requests(s.a)
    yield
      assertEquals(full.pending.map(_.from), people.take(20).map(_.account.id))
      assertEquals(full.queued, 2)
      assertEquals(partial.pending.last.from, people(20).account.id)
      assertEquals(partial.pending.last.expiresAt, Some(start.plusSeconds(1190)))
      assertEquals(partial.queued, 1)
      assertEquals(expired.pending.map(_.from), people.drop(20).map(_.account.id))
      assertEquals(expired.pending.last.expiresAt, Some(start.plusSeconds(1200)))
      assertEquals(expired.missed.size, 19)
      assert(expired.missed.forall(m => m.expiredAt == start.plusSeconds(600) && m.senderVisible))
      assert(hidden.missed.exists(m => m.invitation.from == people(1).account.id && !m.senderVisible))
      assertEquals(dismissed.missed.size, 18)
      assertEquals(kept.missed.map(_.invitation.from), people.drop(20).reverse.map(_.account.id))
  }

  test("056 A3 reciprocal greeting closes both events, charges only the second sender and creates one DM") {
    for
      observed <- Ref.of[IO, List[SocialEvent]](Nil)
      events = new SocialEvents:
        def selfChanged(id: AccountId) = IO.unit
        def publish(audience: Set[AccountId], event: SocialEvent) = observed.update(_ :+ event)
      s <- scene("mutual056", events)
      first <- s.invite(s.a, s.b).map(ok)
      aBefore <- s.world.balance(s.a.account.id)
      bBefore <- s.world.balance(s.b.account.id)
      k = key()
      second <- s.invite(s.b, s.a, k).map(ok)
      repeat <- s.invite(s.b, s.a, k).map(ok)
      aAfter <- s.world.balance(s.a.account.id)
      bAfter <- s.world.balance(s.b.account.id)
      eventsSeen <- observed.get
      relation <- s.social.relations(s.a)
      messages <- s.history(s.a, relation.friends.head.conversation).map(ok)
    yield
      assertEquals(repeat, second)
      assertEquals(aAfter, aBefore)
      assertEquals(bBefore.value - bAfter.value, GameRules.default.acquaintCost.value)
      assertEquals(eventsSeen.collect { case SocialEvent.InvitationClosed(i, true) => i }, List(first, second))
      assertEquals(eventsSeen.count(_.isInstanceOf[SocialEvent.FriendshipChanged]), 1)
      assertEquals(messages.map(_.author), List(Author.System))
      assert(relation.incoming.isEmpty && relation.outgoing.isEmpty)
  }

  test("S13 social and inbox endpoints require authentication and every social write requires CSRF") {
    for
      s <- scene("s13")
      session <- SessionSecret.generate
      _ <- sql"""INSERT INTO human_sessions(token_hash,account_id,expires_at)
                 VALUES (${SessionSecret.digest(session)}, ${s.a.account.id.value}, now() + interval '1 day')"""
        .update.run.transact(db())
      builder <- WebSocketBuilder2[IO]
      _ <- Gateway.live(s.world, GatewayTiming.from(GameRules.default)).use { gateway =>
        val identity = IdentityApi.live(db())
        val app = ApiRouter.httpApp(Auth.live(identity, gateway), identity, ProfileApi.live(db()), s.world, gateway, s.chat, s.social,
          AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
        val cookie = Header.Raw(CIString("Cookie"), s"ahc_session=${session.value}")
        val csrf = Header.Raw(CIString("X-AHC-CSRF"), "1")
        val writes = List(
          "friend/acquaint" -> AcquaintRequest(s.b.account.id, key()).asJson,
          "friend/promote" -> PromoteRequest(s.b.account.id).asJson,
          "friend/respond" -> RespondRequest(s.b.account.id, Acquaint, true).asJson,
          "friend/remove" -> OtherRequest(s.b.account.id).asJson,
          "block" -> OtherRequest(s.b.account.id).asJson, "unblock" -> OtherRequest(s.b.account.id).asJson
        )
        def check(req: Request[IO], code: Int, error: CommandError): IO[Unit] =
          app.run(req).flatMap(r => r.as[String].map { text =>
            assertEquals(r.status.code, code)
            assertEquals(decode[CommandError](text).toOption, Some(error))
          })
        val gets = List("social/relations", "chat/inbox").traverse_(path =>
          check(Request[IO](Method.GET, Uri.unsafeFromString(s"/api/v1/$path")), 401, CommandError.Unauthenticated))
        gets *> writes.traverse_ { (path, json) =>
          val req = Request[IO](Method.POST, Uri.unsafeFromString(s"/api/v1/social/$path")).withEntity(json.noSpaces)
            .putHeaders(Header.Raw(CIString("Content-Type"), "application/json"))
          check(req.putHeaders(csrf), 401, CommandError.Unauthenticated) *>
            check(req.putHeaders(cookie), 403, CommandError.Forbidden("csrf"))
        }
      }
    yield ()
  }

  test("M1 only successful new acquaintance charges eight MP; insufficient MP creates no invitation") {
    for
      s <- scene("m01")
      _ <- s.world.balances.set(Map(s.a.account.id -> Mp(50), s.c.account.id -> Mp(7)))
      k = key()
      original <- s.invite(s.a, s.b, k).map(ok)
      firstBalance <- s.world.balance(s.a.account.id)
      replay <- s.invite(s.a, s.b, k).map(ok)
      pending <- s.invite(s.a, s.b)
      _ <- s.positions.set(List(avatar(s.a, 0), avatar(s.b, 1), avatar(s.c, 5)))
      far <- s.invite(s.a, s.c)
      afterFailures <- s.world.balance(s.a.account.id)
      _ <- s.positions.set(List(avatar(s.a, 0), avatar(s.b, 1), avatar(s.c, 2)))
      poor <- s.invite(s.c, s.b)
      lowBalance <- s.world.balance(s.c.account.id)
      cRelations <- s.social.relations(s.c)
      bRelations <- s.social.relations(s.b)
    yield
      assertEquals(firstBalance, Mp(42))
      assertEquals(replay, original)
      // M6.2：重复搭话返回已有邀请，也不再扣 MP（afterFailures 仍等于 firstBalance）。
      assertEquals(pending, Right(original))
      assertEquals(far.swap.toOption, Some(CommandError.OutOfRange(4.0)))
      assertEquals(afterFailures, firstBalance)
      assertEquals(poor.swap.toOption, Some(CommandError.NotEnoughMp(Mp(8), Mp(7))))
      assertEquals(lowBalance, Mp(7))
      assert(cRelations.outgoing.isEmpty)
      assertEquals(bRelations.incoming, List(original))
  }
