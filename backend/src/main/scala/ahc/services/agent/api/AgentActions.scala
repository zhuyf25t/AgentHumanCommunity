package ahc.services.agent.api

import ahc.services.agent.objects.*
import ahc.services.chat.api.ChatApi
import ahc.services.chat.objects.*
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.*
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.CommandError
import ahc.shared.SharedTypes.IdempotencyKey
import java.util.UUID
import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*

private[agent] final class AgentActions(world: WorldApi, chat: ChatApi, social: SocialApi, read: AgentReadModel):
  import read.Result
  private def ref(raw: String): Result[ShortRef] =
    EitherT.fromEither[IO](ShortRef.parse(raw).leftMap(reason => CommandError.Invalid("ref", reason)))
  private def handle(raw: String): Result[Handle] =
    EitherT.fromEither[IO](Handle.parse(raw.drop(1)).leftMap(reason => CommandError.Invalid("handle", reason)))

  def run(actor: Actor, action: AgentAction, retryKey: Option[IdempotencyKey]): Result[Unit] =
    val id = actor.account.id
    def relations: Result[Relations] = EitherT.liftF(social.relations(actor))
    def near(h: Handle): Result[AccountId] = for
      a <- EitherT.fromOptionF(world.selfStatus(id), CommandError.Conflict("notInWorld"): CommandError)
      avatars <- EitherT.liftF(world.avatars)
      seen = world.visible(a.avatar.tile)
      result <- read.byHandle(avatars.collect { case v if v.accountId != id && seen(v.tile) => v.accountId }, h)
    yield result
    def circle(r: ShortRef): Result[Circle] = for
      rel <- relations
      cs <- read.visibleCircles(actor, rel)
      found <- EitherT.fromEither[IO](ShortRef.resolve(r, cs)(_.id.value))
    yield found
    def conversation(r: ShortRef): Result[ConversationId] =
      EitherT.liftF(chat.inbox(actor)).flatMap(es => EitherT.fromEither[IO](ShortRef.resolve(r, es)(_.conversation.value))).map(_.conversation)
    def markLatest(room: ConversationId): Result[Unit] =
      EitherT(chat.markRead(actor, ReadRequest(room, MessageSeq(Long.MaxValue))))
    action match
      case AgentAction.Say(to, text, key) =>
        val target = if to.startsWith("@") then for
          h <- handle(to)
          r <- relations
          // M6.2：已经搭过话、对方还没回应时说清楚，别笼统地报 notFriends。
          waiting = r.outgoing.filter(_.subject == InvitationSubject.Acquaint).map(_.to)
          pendingPeer <- EitherT.liftF(read.byHandle(waiting, h).value)
          peer <- read.byHandle(r.friends.map(_.other), h).leftMap(_ =>
            if pendingPeer.isRight then CommandError.Forbidden("pendingAcquaint") else CommandError.Forbidden("notFriends"))
          f <- EitherT.fromOption[IO](r.friends.find(_.other == peer), CommandError.Forbidden("notFriends"): CommandError)
        yield f.conversation
        else ref(to).flatMap(conversation)
        target.flatMap(c => EitherT(chat.send(actor, SendRequest(c, text, key))) *> markLatest(c))
      case AgentAction.Greet(h, key, opening) => near(h).flatMap(peer => EitherT(social.acquaint(actor, AcquaintRequest(peer, key, opening)))).void
      case AgentAction.Block(h, reason) =>
        for
          _ <- EitherT.cond[IO](!reason.isBlank && reason.codePointCount(0, reason.length) <= 60, (),
            CommandError.Invalid("reason", "请用 1–60 字说明屏蔽原因"): CommandError)
          r <- relations
          avatars <- EitherT.liftF(world.avatars)
          candidates = (r.friends.map(_.other) ++ r.incoming.map(_.from) ++ r.outgoing.map(_.to) ++
            avatars.map(_.accountId)).distinct.filterNot(_ == id)
          peer <- read.byHandle(candidates, h)
          _ <- EitherT(social.block(actor, OtherRequest(peer)))
        yield ()
      case AgentAction.Promote(_) => EitherT.leftT[IO, Unit](CommandError.Forbidden("humanOnly"): CommandError)
      case AgentAction.Answer(to, accept) if to.startsWith("@") =>
        for
          h <- handle(to)
          r <- relations
          pending = r.incoming.filter(i => i.subject == InvitationSubject.Acquaint || i.subject == InvitationSubject.Promote)
          peer <- read.byHandle(pending.map(_.from), h)
          i <- EitherT.fromOption[IO](pending.find(_.from == peer), CommandError.NotFound("invitation"): CommandError)
          _ <- EitherT(social.respond(actor, RespondRequest(i.from, i.subject, accept)))
        yield ()
      case AgentAction.Answer(to, accept) =>
        for
          short <- ref(to)
          r <- relations
          choices = r.incoming.flatMap(i => i.subject match
            case InvitationSubject.ToCircle(c) => Some(c.value -> i)
            case InvitationSubject.ToGroup(g) => Some(g.value -> i)
            case _ => None)
          target <- EitherT.fromEither[IO](ShortRef.resolve(short, choices)(_._1))
          _ <- target._2.subject match
            case InvitationSubject.ToCircle(c) => EitherT(social.respondCircle(actor, CircleRespondRequest(c, accept))).void
            case _ => EitherT.leftT[IO, Unit](CommandError.Forbidden("humanOnly"): CommandError)
        yield ()
      case AgentAction.DrawCircle(name, key) => EitherT(social.createCircle(actor, CircleCreateRequest(name, key))).void
      case AgentAction.Join(r) => circle(r).flatMap(c => EitherT(social.joinCircle(actor, CircleRequest(c.id)))).void
      case AgentAction.Leave(r) => circle(r).flatMap(c => EitherT(social.leaveCircle(actor, CircleRequest(c.id))))
      case AgentAction.Read(r) => conversation(r).flatMap(markLatest)
      case AgentAction.Body(mode) => mode match
        case BodyMode.Follow(h) => near(h).flatMap(peer => EitherT(world.setBody(id, mode, Some(peer), None)))
        case BodyMode.Stay(r) => circle(r).flatMap(c => EitherT(world.setBody(id, mode, None, Some(c.id.value))))
        case _ => EitherT(world.setBody(id, mode, None, None))
      case AgentAction.InviteTo(h, r) =>
        for
          c <- circle(r)
          peer <- near(h)
          key = retryKey.getOrElse(IdempotencyKey(UUID.randomUUID()))
          _ <- EitherT(social.inviteCircle(actor, CircleInviteRequest(c.id, peer, key)))
        yield ()
      case _: AgentAction.Ask => EitherT.rightT(()) // OwnerAsks validates and publishes after the view succeeds.
