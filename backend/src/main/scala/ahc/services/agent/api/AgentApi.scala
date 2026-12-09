package ahc.services.agent.api

import ahc.services.agent.objects.*
import ahc.services.chat.api.ChatApi
import ahc.services.chat.objects.{Author, ChatEvent}
import ahc.services.chat.objects.ChatTypes.MessageSeq
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{BusItem, EventBus, Gateway}
import ahc.services.realtime.objects.Event
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.{Circle, CirclePhase, Openness, SocialEvent}
import ahc.services.social.objects.SocialTypes.CircleId
import ahc.services.world.api.{BodyNotice, WorldApi}
import ahc.services.world.objects.*
import ahc.shared.{CommandError, KeyedLocks}
import io.circe.syntax.*
import io.circe.parser.decode
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import cats.effect.{IO, Ref, Resource}
import cats.syntax.all.*
import fs2.Stream
import fs2.concurrent.SignallingRef
import scala.concurrent.duration.*

trait AgentApi:
  def look(actor: Actor): IO[Either[CommandError, AgentView]]
  def act(actor: Actor, action: AgentAction, retryKey: Option[IdempotencyKey] = None): IO[Either[CommandError, AgentView]]
  def waitFor(actor: Actor, after: Long, timeout: Int): IO[Either[CommandError, AgentDigest]]
  def history(actor: Actor, ref: ShortRef, before: Option[MessageSeq], limit: Int): IO[Either[CommandError, List[Line]]]
  def pendingAsks(actor: Actor): IO[List[OwnerAsk]]
  def answerAsk(actor: Actor, request: AskAnswerRequest): IO[Either[CommandError, Unit]]
  def listen: Resource[IO, Unit]

object AgentApi:
  private val offline = CommandError.Conflict("notInWorld")
  val unavailable: AgentApi = new AgentApi:
    def look(actor: Actor) = IO.pure(Left(offline))
    def act(actor: Actor, action: AgentAction, retryKey: Option[IdempotencyKey]) = IO.pure(Left(offline))
    def waitFor(actor: Actor, after: Long, timeout: Int) = IO.pure(Left(offline))
    def history(actor: Actor, ref: ShortRef, before: Option[MessageSeq], limit: Int) = IO.pure(Left(offline))
    def pendingAsks(actor: Actor) = IO.pure(Nil)
    def answerAsk(actor: Actor, request: AskAnswerRequest) = IO.pure(Left(offline))
    def listen = Resource.unit

  private final case class Mail(buffer: EventBuffer = EventBuffer(), gateEpoch: Long = 0)
  private type Box = SignallingRef[IO, Mail]
  def live(map: LoadedMap, world: WorldApi, social: SocialApi, chat: ChatApi, profile: ProfileApi,
           gateway: Gateway, bus: EventBus): IO[AgentApi] = withClock(world, social, chat, profile, gateway, bus, Timestamp.now)

  private[ahc] def withClock(world: WorldApi, social: SocialApi, chat: ChatApi, profile: ProfileApi,
      gateway: Gateway, bus: EventBus, clock: IO[Timestamp]): IO[AgentApi] = for
    names <- Ref.of[IO, Map[AccountId, Handle]](Map.empty)
    boxes <- Ref.of[IO, Map[AccountId, Box]](Map.empty)
    waiting <- Ref.of[IO, Set[AccountId]](Set.empty)
    phases <- Ref.of[IO, Map[CircleId, Circle]](Map.empty)
    askState <- Ref.of[IO, Map[AccountId, OwnerAsks.Inbox]](Map.empty)
    inviteLocks <- KeyedLocks.create[AccountId]
    model = new AgentReadModel(world, social, chat, profile, names, clock)
  yield new Live(world, social, gateway, bus, model, new AgentActions(world, chat, social, model), boxes, waiting, phases, inviteLocks, askState, clock)

  private final class Live(world: WorldApi, social: SocialApi, gateway: Gateway, bus: EventBus,
      model: AgentReadModel, actions: AgentActions, boxes: Ref[IO, Map[AccountId, Box]],
      waiting: Ref[IO, Set[AccountId]], phases: Ref[IO, Map[CircleId, Circle]], inviteLocks: KeyedLocks[AccountId],
      askState: Ref[IO, Map[AccountId, OwnerAsks.Inbox]], clock: IO[Timestamp]) extends AgentApi:
    private val asks = new OwnerAsks(askState, inviteLocks, clock, bus,
      (id, ref, choice, at) => update(id)(_.append(AgentEvent.Answered(ref, choice), at)))
    def pendingAsks(actor: Actor) = asks.pending(actor.account.id)
    def answerAsk(actor: Actor, request: AskAnswerRequest) = asks.answer(actor.account.id, request)

    private def mailbox(id: AccountId): IO[Box] = boxes.get.flatMap(_.get(id) match
      case Some(b) => IO.pure(b)
      case None => SignallingRef[IO, Mail](Mail()).flatMap(b => boxes.modify { current =>
        val selected = current.getOrElse(id, b)
        (current.updated(id, selected), selected)
      }))

    def look(actor: Actor) = model.view(actor).value
    def act(actor: Actor, action: AgentAction, retryKey: Option[IdempotencyKey]) =
      def run =
        val allowed = action match
          case _: AgentAction.Say | _: AgentAction.Greet | _: AgentAction.DrawCircle | _: AgentAction.InviteTo | _: AgentAction.Join =>
            cats.data.EitherT(world.checkSocial(actor.account.id))
          case _ => cats.data.EitherT.rightT[IO, CommandError](())
        (allowed *> actions.run(actor, action, retryKey) *> model.view(actor)).value
      (action, retryKey) match
        case (ask: AgentAction.Ask, key) => asks.post(actor.account.id, ask, key, run)
        // M6.2：Agent 可以自己屏蔽骚扰者，但必须马上让主人知道；通知走请示卡片，主人在网页能看到并去通讯录撤销。
        case (AgentAction.Block(h, reason), _) => run.flatMap {
          case Right(view) =>
            val notice: AgentAction.Ask = AgentAction.Ask(s"我屏蔽了 @${h.value}：${reason.strip}。如需解除，请到通讯录操作。", List("知道了", "我去看看"))
            // 请示箱满了也不能让已经生效的屏蔽显示为失败。
            asks.post(actor.account.id, notice, None, IO.pure(Right(view))).map(_.orElse(Right(view)))
          case failed => IO.pure(failed)
        }
        case (_: AgentAction.InviteTo, Some(key)) =>
          val id = actor.account.id
          val fingerprint = action.asJson.noSpaces
          inviteLocks.withKey(id) { IO.uncancelable { _ =>
            clock.flatMap(now => social.agentReceipt(id, key, now).flatMap {
              case Some((prior, _)) if prior != fingerprint => IO.pure(Left(CommandError.Conflict("idempotencyKey")))
              case Some((_, raw)) =>
                IO.fromEither(decode[AgentView](raw).map(view => Right(view): Either[CommandError, AgentView])
                  .orElse(decode[CommandError](raw).map(Left(_))))
              case None => run.flatTap { result =>
                social.rememberAgentReceipt(id, key, fingerprint, result.fold(_.asJson, _.asJson).noSpaces, now)
              }
            })
          } }
        case _ => run
    def history(actor: Actor, ref: ShortRef, before: Option[MessageSeq], limit: Int) =
      model.history(actor, ref, before, limit).value

    def waitFor(actor: Actor, after: Long, timeout: Int): IO[Either[CommandError, AgentDigest]] =
      val id = actor.account.id
      def digest(box: Box): IO[Either[CommandError, AgentDigest]] =
        gateway.gate(id).flatMap(g => if g.blockers.nonEmpty then IO.pure(Left(CommandError.Paused(g.blockers)))
          else box.get.flatMap { mail =>
            val (gap, events) = mail.buffer.after(after)
            look(actor).map(_.map(AgentDigest(mail.buffer.cursor, gap, events, _)))
          })
      val conflict = Left(CommandError.Conflict("wait already pending"))
      mailbox(id).flatMap { box => box.get.flatMap { start =>
        if timeout == 0 || start.buffer.cursor > after then
          waiting.get.flatMap(s => if s(id) then IO.pure(conflict) else digest(box))
        else
          val acquire = waiting.modify(s => if s(id) then (s, false) else (s + id, true))
          Resource.make(acquire)(ok => waiting.update(_ - id).whenA(ok)).use {
            case false => IO.pure(conflict)
            case true => gateway.gate(id).flatMap { gate =>
              if gate.blockers.nonEmpty then IO.pure(Left(CommandError.Paused(gate.blockers)))
              else box.discrete.filter(m => m.gateEpoch != start.gateEpoch || m.buffer.cursor > after)
                .take(1).compile.drain.timeoutTo(timeout.seconds, IO.unit) *> digest(box)
            }
          }
      }}

    private def update(id: AccountId)(f: EventBuffer => EventBuffer): IO[Unit] =
      mailbox(id).flatMap(_.update(m => m.copy(buffer = f(m.buffer))))

    private def landmark(c: Circle): IO[Option[Circle]] =
      val stage = Option.unless(c.phase == CirclePhase.Dissolved)(c.center -> (c.phase == CirclePhase.Settled(Openness.Open)))
      world.bodyCircle(c.id.value, stage) *> phases.modify { prior =>
        (prior.updatedWith(c.id)(_ => stage.map(_ => c)), prior.get(c.id))
      }
    private def body(n: BodyNotice): IO[Unit] = n match
      case BodyNotice.Hit(target, by, handle, hp, knockedOut, controller, witnesses, at) =>
        update(target)(_.append(AgentEvent.Hit(handle, hp, knockedOut), at)) *>
          bus.publish(witnesses, Event.World(WorldEvent.Repelled(target, by, controller))) *>
          bus.selfChanged(by) *> bus.selfChanged(target)
      case BodyNotice.Done(id, reason, at) => update(id)(_.append(AgentEvent.BodyDone(reason), at))
      case BodyNotice.Sight(id, ids, at) =>
        ids.toList.parTraverse(model.handle).flatMap(hs => update(id)(_.sight(hs.flatten.toSet, at)))

    private def route(item: BusItem): IO[Unit] = item match
      case BusItem.SelfChanged(_) => IO.unit
      case BusItem.Domain(_, Event.World(WorldEvent.GateChanged(id, gate))) if gate.blockers.nonEmpty =>
        boxes.get.flatMap(_.get(id).traverse_(_.update(m => m.copy(gateEpoch = m.gateEpoch + 1,
          buffer = m.buffer.copy(visible = Set.empty)))))
      case BusItem.Domain(_, Event.World(_)) => IO.unit
      case BusItem.Domain(audience, e) =>
        e match
          case Event.Chat(ChatEvent.Posted(msg, _)) => msg.author match
            case Author.System => IO.unit
            case Author.Player(author, _) =>
              (clock, model.handle(author)).tupled.flatMap { (at, sender) =>
                (audience - author).toList.parTraverse_ { id =>
                  social.agentRelations(id).flatMap(model.place(msg.conversation, _)).flatMap { p =>
                    classify(id, e, TriageContext(p, sender), at)
                  }
                }
              }
          case Event.Social(SocialEvent.InvitationSent(i)) if audience(i.to) =>
            clock.flatMap(at => model.invite(i, at).flatMap(b => classify(i.to, e, TriageContext(invite = b), at)))
          case Event.Social(SocialEvent.CircleChanged(c)) =>
            for
              prior <- landmark(c)
              online <- world.avatars
              at <- clock
              members = c.members.toSet ++ prior.toList.flatMap(_.members)
              viewers = online.collect { case a if audience(a.accountId) && world.visible(a.tile)(c.center) => a.accountId }.toSet
              _ <- audience.intersect(members ++ viewers).toList.parTraverse_ { id =>
                classify(id, e, TriageContext(visibleCircle = viewers(id) || members(id), previousCirclePhase = prior.map(_.phase)), at)
              }
            yield ()
          case _ => IO.unit

    private def classify(id: AccountId, e: Event, ctx: TriageContext, at: Timestamp): IO[Unit] =
      model.handle(id).flatMap(_.traverse_ { h =>
        Triage.classify(id, h, e, ctx) match
          case Wake.Now(event) => update(id)(_.append(event, at))
          case Wake.Batch(ref, place, line) => e match
            case Event.Chat(ChatEvent.Posted(msg, _)) => update(id)(_.batch(msg.conversation, ref, place, List(line), at))
            case _ => IO.unit
          case Wake.Ignore => IO.unit
      })

    def listen: Resource[IO, Unit] = for
      items <- bus.subscribeAll()
      _ <- Resource.eval(social.activeCircles.flatMap(_.traverse_(landmark)))
      notify = (work: IO[Unit]) => work.handleErrorWith(e => IO.println(s"Agent 事件读取失败（${e.getClass.getSimpleName}）"))
      _ <- items.evalMap(i => notify(route(i))).compile.drain.background
      _ <- world.bodyNotices.evalMap(n => notify(body(n))).compile.drain.background
      _ <- Stream.awakeEvery[IO](1.second).evalMap(_ => asks.sweep *> (clock, boxes.get).tupled.flatMap { (now, all) =>
        all.values.toList.traverse_(b => b.get.flatMap(m => b.update(x => x.copy(buffer = x.buffer.flush(now))).whenA(m.buffer.batches.nonEmpty)))
      }).compile.drain.background
    yield ()
