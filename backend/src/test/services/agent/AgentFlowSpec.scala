package services.agent

import cats.effect.IO
import cats.syntax.all.*
import io.circe.Json
import java.util.UUID
import scala.concurrent.duration.*
import services.agent.api.*
import services.agent.objects.*
import services.agent.utils.{AgentRuntime, OwnerQuestions}
import services.chat.api.{ClearHistoryMessage, SendMessage}
import services.chat.objects.{ChatEvent, ConversationId, MessageBody}
import services.identity.api.{IssuePairingCodeMessage, PairAgentMessage, ResolveActorMessage}
import services.identity.objects.{Actor, ActorKind, PairRequest}
import services.realtime.api.{AgentSeenMessage, RealtimeRuntime, SubscribeRealtimeMessage}
import services.realtime.objects.{BusDelivery, BusItem, DroppedCount, Event}
import services.social.api.{AcquaintMessage, GetRelationsMessage, RemoveFriendMessage, RespondCircleMessage, SocialRuntime}
import services.social.objects.{ChannelName, CircleId, InvitationSubject}
import services.system.api.{ArtRuntime, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, IdempotencyKey, Timestamp}
import services.world.{WorldFixture, WorldTestPlacement}
import services.world.api.*
import services.world.objects.*

/** 使用独立 PostgreSQL、真实配对凭证、世界和订阅，手动推进各事件的交付时机。 */
final class AgentFlowSpec extends munit.CatsEffectSuite:
  override val munitIOTimeout: Duration = 3.minutes

  private def right[E, A](result: Either[E, A]): A = result.fold(e => fail(e.toString), identity)
  private def key(n: Long): IdempotencyKey = IdempotencyKey.fromGenerated(new UUID(0L, n))

  test("从配对、总图、请示、入区和行动，直到等待时被主人接管") {
    WorldFixture.resource().use { f =>
      given tx: Transactions = f.tx
      given world: WorldRuntime = f.world
      given realtime: RealtimeRuntime = f.realtime
      given ArtRuntime = f.art
      given SocialRuntime = f.social
      given KeyedLocks[ConversationId] = f.locks
      for
        owner <- f.register("agent_owner").map(_.actor)
        peer <- f.register("agent_friend")
        id = owner.account.id
        code <- tx.run(IssuePairingCodeMessage(owner)).map(right(_))
        token <- tx.run(PairAgentMessage(PairRequest(code.code))).map(right(_))
        agent <- tx.run(ResolveActorMessage(None, Some(token.token))).map(right(_))
        _ = assertEquals(agent.via, ActorKind.Agent)
        gate <- tx.run(AgentSeenMessage(id)).map(right(_))
        _ <- tx.run(SetDelegationMessage(owner, DelegationRequest(ControlChoice.Agent,
          gate.presence.revision))).map(right(_))
        runtime <- tx.live(OpenAgentRuntimeMessage(7)).map(right(_))
        another <- tx.live(OpenAgentRuntimeMessage(7)).map(right(_))
        _ = assertNotEquals(runtime.epoch, another.epoch)
        _ <- {
          given AgentRuntime = runtime
          for
            initial <- tx.live(WaitMessage(agent, 0L, None, Some(0))).map(right(_))
            _ = assertEquals(initial.view, AgentView(None, Nil, Nil, Nil, Nil, Nil))
            _ <- tx.live(WaitMessage(agent, 0L, None, Some(8))).map(r => assert(r.isLeft))
            _ <- tx.live(WaitMessage(agent, -1L, None, Some(0))).map(r => assert(r.isLeft))
            _ <- tx.live(WaitMessage(agent, 9007199254740992L, None, Some(0))).map(r => assert(r.isLeft))
            _ <- tx.run(GetSettingsMessage(id)).map(r =>
              assertEquals(r, Left(CommandError.NotFound("agentSettings"))))
            zero = AgentSettings.recommended.copy(greets = right(GreetRate.parse(0)),
              circles = right(CircleRate.parse(0)))
            _ <- tx.run(PutSettingsMessage(agent, zero)).map(r =>
              assertEquals(r, Left(CommandError.Forbidden(ForbiddenReason.HumanOnly))))
            saved <- tx.run(PutSettingsMessage(owner, zero)).map(right(_))
            _ <- assertIO(tx.run(GetSettingsMessage(id)), Right(saved))
            _ <- questions(owner, agent, peer.actor)
            _ <- tx.live(ActMessage(agent, AgentAction.Promote(peer.actor.account.handle), None)).map(r =>
              assertEquals(r, Left(CommandError.Forbidden(ForbiddenReason.HumanOnly))))
            atlas <- tx.run(GetAtlasMessage(agent)).map(right(_))
            request = EnterWorldRequest(right(ZoneId.parse("auditorium")), atlas.revision)
            _ <- tx.run(EnterWorldMessage(agent, request, None)).map(right(_))
            current <- tx.run(LookMessage(agent)).map(right(_))
            revision = current.me.getOrElse(fail("missing presence")).revision
            _ <- tx.live(ActMessage(agent, AgentAction.DrawCircle(
              right(ChannelName.parse("disabled")), key(10)), None)).map(r =>
              assertEquals(r, Left(CommandError.Forbidden(ForbiddenReason.CircleDisabled))))
            _ <- tx.run(LookMessage(agent)).map(r => assertEquals(right(r).me.map(_.mp), current.me.map(_.mp)))
            moved <- tx.live(ActMessage(agent, AgentAction.Body(BodyMode.Wander, revision), None)).map(right(_))
            _ = assertEquals(moved.me.map(_.body), Some(BodyMode.Wander))
            _ = assertNotEquals(moved.me.map(_.revision), Some(revision))
            _ <- tx.live(ActMessage(agent, AgentAction.Body(BodyMode.Idle, revision), None)).map(r =>
              assertEquals(r, Left(CommandError.Conflict(ConflictReason.StaleWorld))))
            _ <- f.open(peer).use { lease =>
              val missing = right(Json.fromString(new UUID(0L, 99L).toString).as[CircleId])
              val invite = AgentAction.InviteTo(peer.actor.account.handle, missing)
              for
                first <- tx.live(ActMessage(agent, invite, Some(key(11))))
                _ = assertEquals(first, Left(CommandError.NotFound("handle")))
                peerAtlas <- tx.run(GetAtlasMessage(peer.actor)).map(right(_))
                _ <- tx.run(EnterWorldMessage(peer.actor, request.copy(expected = peerAtlas.revision),
                  Some(lease))).map(right(_))
                _ <- WorldTestPlacement.cluster(world, List(id, peer.actor.account.id))
                _ <- assertIO(tx.live(ActMessage(agent, invite, Some(key(11)))), first)
                _ <- tx.live(ActMessage(agent, invite, Some(key(12)))).map(r =>
                  assertEquals(r, Left(CommandError.NotFound("circle"))))
                _ <- tx.live(ActMessage(agent, AgentAction.Greet(peer.actor.account.handle, key(14)), None))
                  .map(r => assertEquals(r, Left(CommandError.Forbidden(ForbiddenReason.GreetDisabled))))
                sight <- tx.run(LookMessage(agent)).map(right(_))
                _ = assertEquals(sight.nearby.map(_.handle), List(peer.actor.account.handle))
                expected = sight.me.getOrElse(fail("missing presence")).revision
                follow = BodyMode.Follow(peer.actor.account.handle)
                next <- tx.live(ActMessage(agent, AgentAction.Body(follow, expected), None)).map(right(_))
                _ = assertEquals(next.me.map(_.body), Some(follow))
                _ <- notices(agent, peer.actor, revision)
                _ <- directChat(owner, agent, peer.actor)
                _ <- inviteReplay(f, owner, agent, peer.actor)
              yield ()
            }
            _ <- gateAndLoss(owner, agent)
          yield ()
        }
      yield ()
    }
  }

  private def questions(owner: Actor, agent: Actor, other: Actor)(
    using runtime: AgentRuntime, tx: Transactions, realtime: RealtimeRuntime, world: WorldRuntime,
    art: ArtRuntime, social: SocialRuntime, locks: KeyedLocks[ConversationId]
  ): IO[Unit] =
    val id = owner.account.id
    val ask: AgentAction.Ask = AgentAction.Ask(" Which? ", List(" A ", "B"))
    val post = tx.live(ActMessage(agent, ask, Some(key(1))))
    val choice = right(ChoiceIndex.parse(1))
    for
      resource <- tx.live(SubscribeRealtimeMessage(Some(id))).map(right(_))
      _ <- resource.use { stream =>
        for
          results <- List(post, post).parSequence
          _ = assert(results.forall(_.isRight))
          pending <- tx.live(GetAsksMessage(owner)).map(right(_))
          _ = assertEquals(pending.map(_.options), List(List("A", "B")))
          card = pending.head
          _ <- OwnerQuestions.post(other.account.id, ask, Some(key(1)), Right(())).map(right(_))
          _ <- tx.live(AnswerAskMessage(agent, card.id, choice)).map(r =>
            assertEquals(r, Left(CommandError.Forbidden(ForbiddenReason.HumanOnly))))
          _ <- tx.live(AnswerAskMessage(owner, card.id, right(ChoiceIndex.parse(3)))).map(r =>
            assertEquals(r, Left(CommandError.Invalid("choice", "out of range"))))
          answer = tx.live(AnswerAskMessage(owner, card.id, choice))
          done <- List(answer, answer).parSequence
          _ = assertEquals(done.count(_.isRight), 1)
          _ = assertEquals(done.count(_ == Left(CommandError.Conflict(ConflictReason.AskClosed))), 1)
          _ <- post.map(right(_))
          _ <- tx.live(GetAsksMessage(owner)).map(r => assert(right(r).isEmpty))
          peerQuestions <- tx.live(GetAsksMessage(other)).map(right(_))
          _ = assertEquals(peerQuestions.map(_.id), List(card.id))
          _ <- OwnerQuestions.sweep(other.account.id, peerQuestions.head.expiresAt)
          _ <- OwnerQuestions.sweep(other.account.id, peerQuestions.head.expiresAt)
          peerBox <- runtime.mailbox(other.account.id).flatMap(_.get)
          _ = assertEquals(peerBox.buffer.recent.map(_.event),
            Vector[AgentEvent](AgentEvent.Answered(card.id, AskOutcome.Expired)))
          notices <- stream.take(2).compile.toList.timeout(3.seconds)
          _ = assertEquals(notices.map(_.item),
            List[BusItem](BusItem.AskPosted(id, card), BusItem.AskClosed(id, card.id)))
          _ <- notices.traverse_(d => tx.run(ConsumeAgentEventMessage(d)).map(right(_)))
          box <- runtime.mailbox(id).flatMap(_.get)
          _ = assertEquals(box.buffer.recent.map(_.event),
            Vector[AgentEvent](AgentEvent.Answered(card.id, AskOutcome.Selected(choice))))
          _ <- (2L to 6L).toList.traverse_(n =>
            OwnerQuestions.post(id, ask, Some(key(n)), Right(())).map(right(_)))
          sixth <- OwnerQuestions.post(id, ask, Some(key(7)), Right(()))
          _ = assertEquals(sixth, Left(CommandError.Conflict(ConflictReason.NotEligible)))
          _ <- OwnerQuestions.sweep(id, card.expiresAt.plusSeconds(60))
          _ <- tx.live(GetAsksMessage(owner)).map(r => assert(right(r).isEmpty))
          _ <- assertIO(OwnerQuestions.post(id, ask, Some(key(7)), Right(())), sixth)
        yield ()
      }
    yield ()

  private def notices(agent: Actor, peer: Actor, old: WorldRevision)(
    using runtime: AgentRuntime, tx: Transactions, realtime: RealtimeRuntime,
    world: WorldRuntime, art: ArtRuntime
  ): IO[Unit] =
    val account = agent.account.id
    for
      ref <- runtime.mailbox(account)
      earlier <- ref.get
      current <- tx.run(LookMessage(agent)).map(right(_))
      revision = current.me.getOrElse(fail("missing presence")).revision
      at <- IO.realTimeInstant.map(Timestamp.fromInstant)
      _ <- tx.run(ConsumeWorldNoticeMessage(WorldNotice.Sight(account, revision,
        Set(peer.account.id), at, revision))).map(right(_))
      _ <- tx.run(ConsumeWorldNoticeMessage(WorldNotice.Sight(account, old, Set.empty, at, old))).map(right(_))
      _ <- tx.run(ConsumeWorldNoticeMessage(WorldNotice.Done(account, old, BodyDoneReason.Arrived, at)))
        .map(right(_))
      _ <- tx.run(ConsumeWorldNoticeMessage(WorldNotice.Hit(account, peer.account.id,
        peer.account.handle, Hp.zero, Set(peer.account.id), at))).map(right(_))
      now <- ref.get
      _ = assertEquals(now.buffer.visible, Set(peer.account.handle))
      _ = assertEquals(now.buffer.cursor, earlier.buffer.cursor + 3L)
      _ = assertEquals(now.buffer.recent.takeRight(3).map(_.event), Vector[AgentEvent](
        AgentEvent.Approached(peer.account.handle), AgentEvent.BodyDone(old, BodyDoneReason.Arrived),
        AgentEvent.Hit(peer.account.handle, Hp.zero)))
      latest <- tx.run(LookMessage(agent)).map(right(_))
      _ = assertEquals(latest.me.map(_.revision), Some(revision))
    yield ()

  private def gateAndLoss(owner: Actor, agent: Actor)(
    using tx: Transactions, runtime: AgentRuntime, realtime: RealtimeRuntime,
    world: WorldRuntime, art: ArtRuntime
  ): IO[Unit] =
    val id = owner.account.id
    for
      ref <- runtime.mailbox(id)
      cursor <- ref.get.map(_.buffer.cursor)
      _ <- runtime.dropped.set(None)
      signal = BusItem.SelfChanged(id)
      _ <- tx.run(ConsumeAgentEventMessage(BusDelivery(DroppedCount.zero, signal))).map(right(_))
      restored <- tx.live(WaitMessage(agent, cursor, Some(runtime.epoch), Some(0))).map(right(_))
      _ = assert(restored.gap)
      _ = assertEquals(restored.cursor, cursor + 1L)
      _ <- tx.run(ConsumeAgentEventMessage(BusDelivery(DroppedCount.zero, signal))).map(right(_))
      _ <- assertIO(ref.get.map(_.buffer.cursor), restored.cursor)
      _ <- (1 to 2).toList.traverse_(_ =>
        tx.run(ConsumeAgentEventMessage(BusDelivery(DroppedCount.max, signal))).map(right(_)))
      _ <- assertIO(ref.get.map(_.buffer.cursor), restored.cursor + 2L)
      current <- tx.run(GetGateMessage(id)).map(right(_))
      wait = tx.live(WaitMessage(agent, restored.cursor + 2L, Some(runtime.epoch), None))
      _ <- wait.background.use { completed =>
        for
          _ <- ref.discrete.find(_.waiting).compile.drain.timeout(3.seconds)
          _ <- tx.live(WaitMessage(agent, 0L, None, Some(0))).map(r =>
            assertEquals(r, Left(CommandError.Conflict(ConflictReason.WaitAlreadyPending))))
          _ <- tx.run(GetSettingsMessage(id)).timeout(3.seconds).map(right(_))
          gate <- tx.run(SetDelegationMessage(owner, DelegationRequest(ControlChoice.Human,
            current.presence.revision))).map(right(_))
          change = BusItem.Domain(Set(id), Event.World(WorldEvent.GateChanged(id, gate)))
          _ <- tx.run(ConsumeAgentEventMessage(BusDelivery(DroppedCount.max, change))).map(right(_))
          outcome <- completed.timeout(4.seconds)
          result <- outcome.embedNever
          _ = assert(result.left.exists {
            case CommandError.Paused(blockers) => blockers.contains(Blocker.HumanControl)
            case _ => false
          })
        yield ()
      }
      _ <- assertIO(ref.get.map(_.waiting), false)
    yield ()

  private def directChat(owner: Actor, agent: Actor, peer: Actor)(
    using runtime: AgentRuntime, tx: Transactions, realtime: RealtimeRuntime,
    world: WorldRuntime, art: ArtRuntime, social: SocialRuntime, locks: KeyedLocks[ConversationId]
  ): IO[Unit] =
    val id = owner.account.id
    val target = peer.account.handle
    val accept = AgentAction.Answer(AgentTarget.Person(target), true)
    for
      _ <- tx.run(AcquaintMessage(peer, id, key(18), None)).map(right(_))
      _ <- tx.live(ActMessage(agent, accept, None)).map(right(_))
      relations <- tx.run(GetRelationsMessage(id)).map(right(_))
      room = relations.friends.find(_.other == peer.account.id).getOrElse(fail("missing friend")).conversation
      subscription <- tx.live(SubscribeRealtimeMessage(Some(id))).map(right(_))
      before <- runtime.mailbox(id).flatMap(_.get.map(_.buffer.cursor))
      posted <- subscription.use { stream =>
        for
          first <- tx.run(SendMessage(peer, room, right(MessageBody.parse("first")), key(21))).map(right(_))
          last <- tx.run(SendMessage(peer, room, right(MessageBody.parse("second")), key(22))).map(right(_))
          deliveries <- stream.filter(_.item match
            case BusItem.Domain(_, Event.Chat(ChatEvent.Posted(_))) => true
            case _ => false).take(2).compile.toList.timeout(5.seconds)
          _ <- deliveries.traverse_(d => tx.run(ConsumeAgentEventMessage(d)).map(right(_)))
        yield (first, last)
      }
      query = tx.live(WaitMessage(agent, before, Some(runtime.epoch), Some(0))).map(right(_))
      initial <- query
      _ = assertEquals(initial.events.size, 2)
      preview = initial.view.chats.filter(_.conversation == room).flatMap(_.lines)
      _ = assertEquals(preview.map(_.via), List(None, Some(ActorKind.Human), Some(ActorKind.Human)))
      _ = assertEquals(preview.tail.map(_.seq), List(posted._1.seq, posted._2.seq))
      _ <- tx.run(ClearHistoryMessage(owner, room, posted._1.seq)).map(right(_))
      filtered <- query
      _ = assertEquals(filtered.events, initial.events.tail)
      _ = assertEquals(filtered.cursor, initial.cursor)
      _ = assertEquals(filtered.view.chats.flatMap(_.lines).map(_.seq), List(posted._2.seq))
      history <- tx.run(GetAgentHistoryMessage(agent, room, None, 20)).map(right(_))
      _ = assertEquals(history.map(_.via), List(Some(ActorKind.Human)))
      say = AgentAction.Say(AgentTarget.Person(target), right(MessageBody.parse("hello")), key(23))
      replied <- tx.live(ActMessage(agent, say, None)).map(right(_))
      _ = assert(replied.chats.forall(_.conversation != room))
      _ <- tx.run(SendMessage(peer, room, right(MessageBody.parse("third")), key(24))).map(right(_))
      retry <- tx.live(ActMessage(agent, say, None)).map(right(_))
      _ = assertEquals(retry.chats.filter(_.conversation == room).map(_.unread), List(1))
      _ <- tx.run(RemoveFriendMessage(peer, id)).map(right(_))
      revoked <- query
      _ = assertEquals(revoked.cursor, initial.cursor)
      _ = assert(revoked.view.chats.isEmpty && revoked.events.isEmpty)
      _ <- tx.run(GetAgentHistoryMessage(agent, room, None, 20)).map(r => assert(r.isLeft))
    yield ()
  private def inviteReplay(f: WorldFixture, owner: Actor, agent: Actor, peer: Actor)(
    using runtime: AgentRuntime, tx: Transactions, realtime: RealtimeRuntime,
    world: WorldRuntime, art: ArtRuntime, social: SocialRuntime, locks: KeyedLocks[ConversationId]
  ): IO[Unit] =
    val id = owner.account.id
    val create = AgentAction.DrawCircle(right(ChannelName.parse("study")), key(30))
    for
      _ <- tx.run(PutSettingsMessage(owner, AgentSettings.recommended)).map(right(_))
      _ <- tx.run(AgentSeenMessage(id)).map(right(_))
      proposed <- tx.live(ActMessage(agent, create, None)).map(right(_))
      circle = proposed.circles.find(_.mine).getOrElse(fail("missing proposed circle")).id
      _ <- tx.run(RespondCircleMessage(peer, circle, true)).map(right(_))
      _ <- f.pilot("agent_guest").use { case (guest, lease) =>
        val target = guest.account.id
        val invite = AgentAction.InviteTo(guest.account.handle, circle)
        val send = tx.live(ActMessage(agent, invite, Some(key(31))))
        def incoming = tx.run(GetRelationsMessage(target)).map(r =>
          right(r).incoming.filter(_.subject == InvitationSubject.ToCircle(circle)))
        for
          atlas <- tx.run(GetAtlasMessage(guest)).map(right(_))
          request = EnterWorldRequest(right(ZoneId.parse("auditorium")), atlas.revision)
          _ <- tx.run(EnterWorldMessage(guest, request, Some(lease))).map(right(_))
          _ <- WorldTestPlacement.cluster(world, List(id, peer.account.id, target))
          _ <- tx.run(AgentSeenMessage(id)).map(right(_))
          both <- List(send, send).parSequence.map(_.map(right(_)))
          _ = assert(both.forall(_.circles.exists(c => c.id == circle && c.mine)))
          _ <- assertIO(incoming.map(_.size), 1)
          _ <- tx.live(ActMessage(agent, AgentAction.InviteTo(peer.account.handle, circle), Some(key(31))))
            .map(r => assertEquals(r, Left(CommandError.Conflict(ConflictReason.IdempotencyKey))))
          _ <- tx.run(RespondCircleMessage(guest, circle, false)).map(right(_))
          _ <- tx.live(ActMessage(agent, AgentAction.Leave(circle), None)).map(right(_))
          replay <- send.map(right(_))
          _ = assert(replay.circles.forall(c => c.id != circle || !c.mine))
          _ <- assertIO(incoming.map(_.size), 0)
        yield ()
      }
    yield ()