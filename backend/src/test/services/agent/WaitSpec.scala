package services.agent

import cats.effect.{Deferred, IO}
import cats.syntax.all.*
import fs2.concurrent.SignallingRef
import java.time.Instant
import java.util.UUID
import scala.concurrent.duration.*
import services.agent.objects.*
import services.agent.utils.{AgentBuffer, WaitSlot}
import services.chat.objects.{ConversationId, MessageBody, MessageSeq}
import services.identity.objects.{ActorKind, Handle}
import services.system.objects.{CommandError, ConflictReason, JsonConventions, Timestamp}

final class WaitSpec extends munit.CatsEffectSuite:
  private def right[E, A](v: Either[E, A]): A = v.fold(e => fail(e.toString), identity)
  private val empty = AgentMailbox(EventBuffer(), 0L, 0L, false, AgentInbox(Vector.empty, Map.empty))
  private val epoch = right(EventEpoch.parse("e" * 32))
  private val at = Timestamp.fromInstant(Instant.EPOCH)
  private val room = ConversationId.fromGenerated(new UUID(0L, 1L))
  private val handle = right(Handle.parse("reader"))
  private val place = ChatPlace.Dm(handle)
  private val event = AgentEvent.Approached(handle)
  private val view = AgentView(None, Nil, Nil, Nil, Nil, Nil)
  private def line(n: Int): Line = Line(right(MessageSeq.parse(n.toLong)), Some((handle, ActorKind.Agent)),
    right(MessageBody.parse("message")), Nil)

  test("只释放自己占用的名额，断连取消可再次等待") {
    for
      ref <- SignallingRef[IO, AgentMailbox](empty)
      ready <- Deferred[IO, Unit]
      run = WaitSlot.reserve(ref, 0, 25, false).use {
        case Right(Some(wait)) => ready.complete(()) *> wait(25.seconds)
        case _ => IO.raiseError(new AssertionError("Expected a suspended waiter"))
      }
      _ <- run.background.use { first =>
        for
          _ <- ready.get.timeout(3.seconds)
          _ <- WaitSlot.reserve(ref, 0L, 0, false).use { value =>
            IO(assertEquals(value.left.toOption,
              Some(CommandError.Conflict(ConflictReason.WaitAlreadyPending))))
          }
          _ <- assertIO(ref.get.map(_.waiting), true)
        yield ()
      }
      _ <- assertIO(ref.get.map(_.waiting), false)
      _ <- WaitSlot.reserve(ref, 0, 25, false).use(result => IO(assert(right(result).nonEmpty)))
      _ <- assertIO(ref.get.map(_.waiting), false)
    yield ()
  }

  test("开始监听前后出现事件或闸门变更都能唤醒") {
    val changes: List[AgentMailbox => AgentMailbox] = List(
      mail => mail.copy(buffer = AgentBuffer.append(mail.buffer, event, at)),
      mail => mail.copy(gateEpoch = mail.gateEpoch + 1))
    changes.traverse_ { update =>
      List(true, false).traverse_ { before =>
        SignallingRef[IO, AgentMailbox](empty).flatMap { box =>
          WaitSlot.reserve(box, 0, 25, false).use {
            case Right(Some(wait)) =>
              val run = wait(25.seconds).timeout(2.seconds)
              if before then box.update(update) *> run
              else (run, IO.cede *> box.update(update)).parTupled.void
            case _ => IO.raiseError(new AssertionError("Expected suspension"))
          } *> assertIO(box.get.map(_.waiting), false)
        }
      }
    }
  }

  test("游标覆盖、断代和漏投保留准确切点，零秒查询不占名额") {
    val two = AgentBuffer.append(AgentBuffer.append(empty.buffer, event, at), event, at)
    val b = (3 to 201).foldLeft(two)((b, _) => AgentBuffer.append(b, event, at))
    val mail = empty.copy(buffer = b)
    val (cursor, gap, events) = AgentBuffer.after(mail, 0, reset = false)
    assertEquals((cursor, gap), (201L, true))
    assertEquals(events.map(_.seq), (2L to 201L).toList)
    assertEquals(AgentBuffer.after(mail, 1, reset = false)._2, false)
    assertEquals(AgentBuffer.after(mail, 201, false)._3, Nil)
    val lost = AgentBuffer.lost(mail)
    assertEquals(AgentBuffer.after(lost, 201L, false), (202L, true, List.empty[EventEnvelope]))
    assertEquals(AgentBuffer.after(lost, 202L, false)._2, false)
    val current = empty.copy(buffer = two)
    for old <- List(1L, 2L, 201L) do
      assertEquals(AgentBuffer.after(current, old, true), (2L, true, two.recent.toList))
    assertEquals(AgentBuffer.after(current, 201L, false), (2L, true, two.recent.toList))
    val full = EventBuffer(cursor = JsonConventions.maxSafeInteger)
    intercept[IllegalStateException](AgentBuffer.append(full, event, at))
    intercept[IllegalStateException](AgentBuffer.lost(empty.copy(buffer = full)))
    SignallingRef[IO, AgentMailbox](current).flatMap { box =>
      List((2L, 0, false), (2L, 1, true), (1L, 1, false)).traverse_ {
        case (after, seconds, reset) => WaitSlot.reserve(box, after, seconds, reset).use { value =>
          IO(assert(right(value).isEmpty)) *> assertIO(box.get.map(_.waiting), false)
        }
      }
    }
  }

  test("先校验原始窗口再按当前资格及清空位置过滤，完全不可见仍推进游标") {
    val said = EventEnvelope(1, at, AgentEvent.Said(room, place, line(1)))
    val summary = EventEnvelope(3, at, AgentEvent.Digest(room, place, List(line(1), line(3)), 4))
    val digest = AgentDigest(epoch, 3L, true, List(said, summary),
      view.copy(chats = List(ChatBrief(room, place, 1, List(line(1))))))
    assert(AgentDigest.checked(digest).isRight)
    val filtered = AgentBuffer.visible(digest, Set(room), Map(room -> line(1).seq))
    assertEquals(filtered.events,
      List(summary.copy(event = AgentEvent.Digest(room, place, List(line(3)), 0))))
    assertEquals(filtered.view.chats, Nil)
    assertEquals(AgentBuffer.visible(digest, Set.empty, Map.empty), AgentDigest(epoch, 3L, true, Nil, view))
    for bad <- List(List(said, said), List(summary, said), List(summary.copy(seq = 4L)),
        List(summary.copy(event = AgentEvent.Digest(room, place, Nil, 0))),
        List(summary.copy(event = AgentEvent.Digest(room, place, List(line(1), line(1)), 0))),
        List(summary.copy(event = AgentEvent.Digest(room, place, List(line(3), line(1)), 0))),
        List(summary.copy(event = AgentEvent.Digest(room, place, (1 to 21).toList.map(line), 0)))) do
      assert(AgentDigest.checked(digest.copy(events = bad)).isLeft)
    val events = (1L to 201L).toList.map(n => said.copy(seq = n))
    assert(AgentDigest.checked(digest.copy(cursor = 201L, events = events)).isLeft)
    assert(AgentDigest.checked(digest.copy(cursor = 201L, events = events.tail)).isRight)
    IO.unit
  }
