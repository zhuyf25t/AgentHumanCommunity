package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.agent.objects.*
import services.agent.utils.{AgentBriefs, AgentBuffer, AgentCircles, AgentRuntime, AgentTriage}
import services.chat.objects.{Author, ChatEvent, Message}
import services.identity.objects.{AccountId, Handle}
import services.identity.tables.AccountTable
import services.realtime.objects.{BusDelivery, BusItem, DroppedCount, Event}
import services.social.api.GetRelationsMessage
import services.social.objects.{Circle, Invitation, InvitationSubject, SocialEvent}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.{GetAvatarsMessage, GetVisibleTilesMessage, GetWorldInfoMessage, WorldRuntime}
import services.world.objects.WorldEvent

/** 串行消费订阅。先核对受众和当前资格，再把信箱变化与累计漏投确认安排在一次提交回调。 */
final case class ConsumeAgentEventMessage(delivery: BusDelivery)(using runtime: AgentRuntime, world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  private type Prepare[A] = EitherT[IO, CommandError, A]

  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val count = delivery.dropped
    val markLost = runtime.boxes.get.flatMap(_.values.toList.traverse_(_.update(AgentBuffer.lost)))
    (for
      previous <- EitherT.liftF[IO, CommandError, Option[DroppedCount]](runtime.dropped.getAndSet(None))
      gap = previous.forall(p => summon[Ordering[DroppedCount]].lt(p, count)) || count == DroppedCount.max
      _ <- if gap then EitherT(PrimeAgentCirclesMessage().plan(connection))
           else EitherT.rightT[IO, CommandError](())
      at <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      deliver <- prepare(connection, at)
      _ <- EitherT.liftF(connection.afterCommit(
        markLost.whenA(gap) *> deliver *> runtime.dropped.set(Some(count))))
    yield ()).value

  private def prepare(connection: Connection, at: Timestamp): Prepare[IO[Unit]] =
    val ignore: Prepare[IO[Unit]] = EitherT.rightT(IO.unit)
    def recheck(id: AccountId, audience: Set[AccountId]): Prepare[IO[Unit]] =
      if !audience.contains(id) then ignore
      else EitherT.rightT(runtime.boxes.get.flatMap(_.get(id).traverse_(
        _.update(m => m.copy(gateEpoch = Math.addExact(m.gateEpoch, 1L))))))
    delivery.item match
      case BusItem.SelfChanged(_) | BusItem.AskPosted(_, _) | BusItem.AskClosed(_, _) => ignore
      case BusItem.Domain(audience, event) => event match
        case Event.Chat(ChatEvent.Posted(message)) => message.author match
          case Author.System => ignore
          case Author.Player(id, _) => chat(connection, message, id, audience - id, at)
        case Event.Social(change) => change match
          case SocialEvent.InvitationSent(i) if audience.contains(i.to) => incoming(connection, i, at)
          case SocialEvent.CircleChanged(c) => circle(connection, c, audience, at)
          case SocialEvent.InvitationSent(_) | SocialEvent.FriendshipChanged(_, _) |
              SocialEvent.GroupChanged(_) | SocialEvent.InvitationClosed(_, _) => ignore
        case Event.World(change) => change match
          case WorldEvent.GateChanged(account, gate) =>
            if gate.blockers.nonEmpty || gate.presence.scene.isEmpty then recheck(account, audience)
            else ignore
          case WorldEvent.ControlChanged(account, None) => recheck(account, audience)
          case WorldEvent.ControlChanged(_, Some(_)) | WorldEvent.Repelled(_, _, _) => ignore

  private def notifyAccount(
    id: AccountId, handle: Handle, context: TriageContext, at: Timestamp
  ): IO[Unit] =
    AgentTriage.classify(handle, context) match
      case Wake.Ignore => IO.unit
      case Wake.Now(event) => runtime.mailbox(id).flatMap(_.update(m =>
        m.copy(buffer = AgentBuffer.append(m.buffer, event, at))))
      case Wake.Batch(room, place, line) => runtime.mailbox(id).flatMap(_.update(m =>
        m.copy(buffer = AgentBuffer.batch(m.buffer, room, place, List(line), at))))

  private def chat(
    connection: Connection, message: Message, author: AccountId, recipients: Set[AccountId], at: Timestamp
  ): Prepare[IO[Unit]] =
    for
      names <- EitherT.liftF[IO, CommandError, Map[AccountId, Handle]](
        AccountTable.handles(connection, recipients + author))
      line = AgentBriefs.line(message, names)
      jobs <- recipients.toList.sorted.traverse { id =>
        EitherT(GetRelationsMessage(id).plan(connection)).map { rel =>
          val context = for
            handle <- names.get(id)
            place <- AgentBriefs.place(message.conversation, rel, names)
          yield notifyAccount(id, handle, TriageContext.Chat(message.conversation, place, line), at)
          context.getOrElse(IO.unit)
        }
      }
    yield jobs.sequence_

  private def incoming(connection: Connection, item: Invitation, at: Timestamp): Prepare[IO[Unit]] =
    val missingDeadline = item.expiresAt.isEmpty && (item.subject == InvitationSubject.Acquaint ||
      item.subject == InvitationSubject.Promote)
    for
      _ <- EitherT.liftF[IO, CommandError, Unit](IO.raiseWhen(missingDeadline)(
        new IllegalStateException("Delivered invitation lacks deadline")))
      relations <- EitherT(GetRelationsMessage(item.to).plan(connection))
      names <- EitherT.liftF(AccountTable.handles(connection, Set(item.to, item.from)))
    yield
      val send = for
        active <- relations.incoming.find(_ == item)
        handle <- names.get(item.to)
        brief <- AgentBriefs.invite(active, names, at)
      yield notifyAccount(item.to, handle, TriageContext.Incoming(brief), at)
      send.getOrElse(IO.unit)

  private def circle(
    connection: Connection, hint: Circle, audience: Set[AccountId], at: Timestamp
  ): Prepare[IO[Unit]] =
    for
      _ <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      old <- EitherT.liftF(runtime.circles.get.map(_.get(hint.id)))
      active <- AgentCircles.refresh(connection, hint.id, snapshot)
      before = old.flatMap(c => AgentBriefs.stage(c.phase))
      after = active.flatMap(c => AgentBriefs.stage(c.phase))
      center = active.orElse(old).filter(AgentCircles.valid(_, snapshot)).map(_.center)
      visible <- center match
        case Some(location) if before != after =>
          EitherT(GetAvatarsMessage().plan(connection)).flatMap { all =>
            all.filter(a => audience.contains(a.accountId) && a.location.scene == location.scene)
              .traverse { a =>
                EitherT(GetVisibleTilesMessage(a.location).plan(connection))
                  .map(tiles => Option.when(tiles.contains(location.tile))(a.accountId))
              }.map(_.flatten.toSet)
          }
        case _ => EitherT.rightT[IO, CommandError](Set.empty[AccountId])
      recipients = (visible ++ old.toList.flatMap(_.members) ++ active.toList.flatMap(_.members)) intersect audience
      names <- EitherT.liftF(AccountTable.handles(connection, recipients))
    yield
      val sync = runtime.circles.update { current =>
        active.fold(current.removed(hint.id))(c => current.updated(c.id, c))
      }
      val send = active.orElse(old).traverse_ { circle =>
        val context = TriageContext.CircleUpdate(circle.id, circle.name, before, after)
        names.toList.traverse_ { case (id, handle) => notifyAccount(id, handle, context, at) }
      }
      sync *> send
