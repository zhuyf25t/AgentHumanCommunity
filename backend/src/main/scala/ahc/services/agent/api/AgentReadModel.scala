package ahc.services.agent.api

import ahc.services.agent.objects.*
import ahc.services.chat.api.ChatApi
import ahc.services.chat.objects.*
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.{Actor, ActorKind}
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.profile.api.ProfileApi
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.*
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.data.EitherT
import cats.effect.{IO, Ref}
import cats.syntax.all.*
import java.time.Duration

private[agent] final class AgentReadModel(world: WorldApi, social: SocialApi, chat: ChatApi, profile: ProfileApi,
                                         handles: Ref[IO, Map[AccountId, Handle]], clock: IO[Timestamp]):
  type Result[A] = EitherT[IO, CommandError, A]
  def handle(id: AccountId): IO[Option[Handle]] = handles.get.flatMap { cache =>
    cache.get(id) match
      case Some(h) => IO.pure(Some(h))
      case None => profile.cardOf(id).flatMap(_.toOption.traverse(c => handles.update(_.updated(id, c.handle)).as(c.handle)))
  }
  def byHandle(ids: Iterable[AccountId], h: Handle): Result[AccountId] =
    EitherT.fromOptionF(ids.toList.distinct.parTraverse(id => handle(id).map(_.filter(_ == h).as(id))).map(_.flatten.headOption),
      CommandError.NotFound("handle"))
  def seconds(now: Timestamp, until: Timestamp): Int =
    math.max(0L, (Duration.between(now.instant, until.instant).toMillis + 999) / 1000).toInt
  def invite(i: Invitation, now: Timestamp): IO[Option[InviteBrief]] =
    if i.expiresAt.exists(expiry => !now.isBefore(expiry)) then IO.pure(None)
    else handle(i.from).map(_.map { from =>
      val (kind, target) = i.subject match
        case InvitationSubject.Acquaint => (InviteKind.Acquaint, None)
        case InvitationSubject.Promote => (InviteKind.Promote, None)
        case InvitationSubject.ToCircle(id) => (InviteKind.ToCircle, Some(ShortRef.from(id.value)))
        case InvitationSubject.ToGroup(id) => (InviteKind.ToGroup, Some(ShortRef.from(id.value)))
      InviteBrief(kind, from, target, i.expiresAt.map(seconds(now, _)))
    })
  def place(id: ConversationId, rel: Relations): IO[Option[ChatPlace]] =
    rel.friends.find(_.conversation == id) match
      case Some(f) => handle(f.other).map(_.map(ChatPlace.Dm.apply))
      case None => IO.pure(rel.circles.find(_.conversation == id).map(c => ChatPlace.InCircle(c.name))
        .orElse(rel.groups.find(_.conversation == id).map(g => ChatPlace.InGroup(g.name))))
  def line(message: Message): IO[Line] = message.author match
    case Author.System => IO.pure(Line(message.seq, None, None, message.body, message.flags))
    case Author.Player(id, via) => handle(id).map(h => Line(message.seq, h, Some(via), message.body, message.flags))
  def visibleCircles(actor: Actor, rel: Relations): Result[List[Circle]] =
    EitherT(social.nearbyCircles(actor)).map(cs => (cs ++ rel.circles).distinctBy(_.id).filterNot(_.phase == CirclePhase.Dissolved))
  def history(actor: Actor, ref: ShortRef, before: Option[MessageSeq], limit: Int): Result[List[Line]] =
    for
      inbox <- EitherT.liftF(chat.inbox(actor))
      e <- EitherT.fromEither[IO](ShortRef.resolve(ref, inbox)(_.conversation.value))
      messages <- EitherT(chat.history(actor, e.conversation, before, limit))
      lines <- EitherT.liftF(messages.traverse(line))
    yield lines
  private def tie(id: AccountId, rel: Relations): Tie =
    if rel.blocked.contains(id) then Tie.Blocked
    else if (rel.incoming ++ rel.outgoing).exists(i => (i.from == id || i.to == id) &&
        (i.subject == InvitationSubject.Acquaint || i.subject == InvitationSubject.Promote)) then Tie.Pending
    else rel.friends.find(_.other == id).fold(Tie.Stranger)(f => f.tier match
      case FriendTier.Permanent => Tie.Friend
      case _ => Tie.TempFriend)

  def view(actor: Actor): Result[AgentView] =
    val me = actor.account.id
    for
      self <- EitherT.fromOptionF(world.selfStatus(me), CommandError.Conflict("notInWorld"): CommandError)
      tile = self.avatar.tile
      seen = world.visible(tile)
      data <- EitherT.liftF((world.avatars, social.relations(actor), chat.inbox(actor), world.bodyMode(me), clock).parTupled)
      (avatars, rel, inbox, mode, now) = data
      near = avatars.filter(a => a.accountId != me && seen(a.tile)).sortBy(a => (a.tile.distanceTo(tile), a.accountId.value)).take(12)
      peers <- EitherT.liftF(near.parTraverse(a => profile.cardOf(a.accountId).map(_.toOption.map { c =>
        val via = a.controller match
          case Controller.Human => ActorKind.Human
          case Controller.Agent(_) => ActorKind.Agent
        NearbyBrief(c.handle, c.face.displayName, via, math.round(tile.distanceTo(a.tile)).toInt,
          Dir8.between(tile, a.tile), tie(a.accountId, rel), c.face.bio, c.face.tags,
          c.face.title, c.face.college, c.face.grade)
      })))
      circles <- visibleCircles(actor, rel)
      rooms = circles.sortBy(c => (tile.distanceTo(c.center), c.id.value)).take(6).flatMap { c =>
        Triage.stage(c.phase).map(CircleBrief(ShortRef.from(c.id.value), c.name, _, c.members.size,
          math.round(tile.distanceTo(c.center)).toInt, Dir8.between(tile, c.center), c.members.contains(me)))
      }
      invites <- EitherT.liftF(rel.incoming.parTraverse(invite(_, now)))
      chats <- EitherT.liftF(inbox.filter(_.unread > 0).take(8).parTraverse { e =>
        (place(e.conversation, rel), chat.history(actor, e.conversation, None, e.unread.min(3))).parTupled.flatMap {
          case (Some(p), Right(messages)) => messages.reverse.traverse(line).map(ls => Some(ChatBrief(ShortRef.from(e.conversation.value), p, e.unread, ls)))
          case _ => IO.pure(None)
        }
      })
      hp = self.avatar.controller match
        case Controller.Agent(v) => Some(v.value)
        case Controller.Human => None
      inCircle = rel.circles.filter(c => c.members.contains(me) && c.phase != CirclePhase.Dissolved &&
        tile.distanceTo(c.center) <= GameRules.default.circleRadius).sortBy(c => (tile.distanceTo(c.center), c.id.value)).headOption
      brief = MeBrief(tile, None, self.mp.value.toInt, hp, self.socialCooldownUntil.filter(now.isBefore).map(seconds(now, _)),
        mode, inCircle.map(c => ShortRef.from(c.id.value)))
    yield AgentView(brief, peers.flatten, rooms, invites.flatten, chats.flatten)
