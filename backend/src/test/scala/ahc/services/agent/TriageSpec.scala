package ahc.services.agent

import ahc.services.agent.objects.*
import ahc.services.chat.objects.*
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.realtime.objects.Event
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.{ChannelName, CircleId}
import ahc.services.world.objects.{ShortRef, Tile}
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import java.time.Instant
import java.util.UUID

class TriageSpec extends munit.FunSuite:
  private val me = AccountId(UUID.randomUUID())
  private val other = AccountId(UUID.randomUUID())
  private val myName = Handle.parse("hen").toOption.get
  private val peer = Handle.parse("neighbor").toOption.get
  private val id = ConversationId(UUID.randomUUID())
  private val ref = ShortRef.from(id.value)
  private val start = Timestamp.fromInstant(Instant.EPOCH)
  private val name = ChannelName.parse("音乐").toOption.get
  private val room = ChatPlace.InCircle(name)
  private val audience = List(me, other)
  private val player = Author.Player(other, ActorKind.Human)
  private def body(text: String): MessageBody = MessageBody.parse(text).toOption.get
  private def posted(text: String, author: Author = player, recipients: List[AccountId] = audience): Event =
    Event.Chat(ChatEvent.Posted(Message(id, MessageSeq(1), author, body(text), Nil, start, ChainHash.genesis), recipients))
  private def classify(event: Event, place: ChatPlace = room): Wake =
    Triage.classify(me, myName, event, TriageContext(Some(place), Some(peer)))
  private def line(n: Int) = Line(MessageSeq(n), Some(peer), Some(ActorKind.Human), body(n.toString), Nil)

  test("DM and exact mentions wake immediately; ordinary circle and group traffic batches") {
    val dm = ChatPlace.Dm(peer)
    assert(classify(posted("hello"), dm).isInstanceOf[Wake.Now])
    for place <- List(room, ChatPlace.InGroup(name)) do
      assert(classify(posted("喂 @hen！"), place).isInstanceOf[Wake.Now])
      assert(classify(posted("你好 @henry"), place).isInstanceOf[Wake.Batch])
      assert(classify(posted("普通消息"), place).isInstanceOf[Wake.Batch])
  }

  test("self messages under either credential, non-audience events and system messages do not wake") {
    for via <- ActorKind.values do assertEquals(classify(posted("@hen", Author.Player(me, via))), Wake.Ignore)
    assertEquals(classify(posted("@hen", Author.System)), Wake.Ignore)
    assertEquals(classify(posted("@hen", recipients = List(other))), Wake.Ignore)
  }

  test("invitations wake only their recipient; visible and member circle changes wake") {
    val i = Invitation(other, me, InvitationSubject.Acquaint, Some(start.plusSeconds(30)))
    val brief = InviteBrief(InviteKind.Acquaint, peer, None, Some(30))
    val ctx = TriageContext(invite = Some(brief))
    assertEquals(Triage.classify(me, myName, Event.Social(SocialEvent.InvitationSent(i)), ctx), Wake.Now(AgentEvent.Invited(brief)))
    assertEquals(Triage.classify(other, peer, Event.Social(SocialEvent.InvitationSent(i)), ctx), Wake.Ignore)
    val c = Circle(CircleId(UUID.randomUUID()), id, other, Tile(4, 5), name, CirclePhase.Settled(Openness.Open), List(other))
    def circleWake(circle: Circle, visible: Boolean) =
      Triage.classify(me, myName, Event.Social(SocialEvent.CircleChanged(circle)), TriageContext(visibleCircle = visible))
    assertEquals(circleWake(c, false), Wake.Ignore)
    assert(circleWake(c, true).isInstanceOf[Wake.Now])
    val sameStage = TriageContext(visibleCircle = true, previousCirclePhase = Some(c.phase))
    assertEquals(Triage.classify(me, myName, Event.Social(SocialEvent.CircleChanged(c)), sameStage), Wake.Ignore)
    assertEquals(circleWake(c.copy(phase = CirclePhase.Dissolved, members = List(me)), false),
      Wake.Now(AgentEvent.CircleChanged(ShortRef.from(c.id.value), name, None)))
  }

  test("approach and departure are debounced per handle for ten seconds; BodyDone is immediately readable") {
    val entered = EventBuffer().sight(Set(peer), start)
    val brieflyGone = entered.sight(Set.empty, start.plusSeconds(1))
    val returned = brieflyGone.sight(Set(peer), start.plusSeconds(9))
    val left = returned.sight(Set.empty, start.plusSeconds(10))
    assertEquals(left.recent.map(_.event), Vector(AgentEvent.Approached(peer), AgentEvent.Left(peer)))
    assertEquals(left.append(AgentEvent.BodyDone("lost"), start.plusSeconds(10)).after(2)._2.map(_.event),
      List(AgentEvent.BodyDone("lost")))
  }

  test("each conversation flushes independently on its eighth line or three minutes from its first line") {
    val second = ConversationId(UUID.randomUUID())
    val seven = EventBuffer().batch(id, ref, room, (1 to 7).map(line).toList, start)
      .batch(second, ShortRef.from(second.value), room, List(line(1)), start.plusSeconds(1))
    val eight = seven.batch(id, ref, room, List(line(8)), start.plusSeconds(3))
    assertEquals(eight.recent.map(_.event), Vector(AgentEvent.Digest(ref, room, (1 to 8).map(line).toList, 0)))
    assertEquals(eight.flush(start.plusSeconds(180)).recent.size, 1)
    assertEquals(eight.flush(start.plusSeconds(181)).recent.last.event, AgentEvent.Digest(ShortRef.from(second.value), room, List(line(1)), 0))
    val late = seven.batch(id, ref, room, List(line(8)), start.plusSeconds(180))
    assertEquals(late.recent.map(_.event), Vector(AgentEvent.Digest(ref, room, (1 to 7).map(line).toList, 0)))
    assertEquals(late.batches(id).lines.toList, List(line(8)))
  }

  test("25 queued lines retain the latest 20 with skipped=5; per-account cursor detects actual gaps") {
    val batch = EventBuffer().batch(id, ref, room, (1 to 25).map(line).toList, start)
    assertEquals(batch.recent.head.event, AgentEvent.Digest(ref, room, (6 to 25).map(line).toList, 5))
    assert(!batch.after(0)._1)
    val full = (1 to 200).foldLeft(batch)((state, _) => state.append(AgentEvent.BodyDone("arrived"), start))
    assertEquals(full.after(0)._2.size, 200)
    assert(full.after(0)._1)
    assert(!full.after(1)._1)
    assertEquals(full.after(200)._2.map(_.seq), List(201L))
  }

  test("ShortRef resolves only accessible objects and reports distinct prefix collisions") {
    val a = UUID.fromString("12abcd34-0000-0000-0000-000000000001")
    val b = UUID.fromString("12abcd34-0000-0000-0000-000000000002")
    val r = ShortRef.parse("12abcd34").toOption.get
    assertEquals(ShortRef.resolve(r, List(a, a))(identity), Right(a))
    val inaccessible = UUID.fromString("98765432-0000-0000-0000-000000000003")
    assertEquals(ShortRef.resolve(r, List(inaccessible))(identity), Left(CommandError.NotFound("ref")))
    assertEquals(ShortRef.resolve(r, List(a, b))(identity), Left(CommandError.Invalid("ref", "ambiguous")))
    assert(ShortRef.parse("12ABCD34").isLeft)
  }
