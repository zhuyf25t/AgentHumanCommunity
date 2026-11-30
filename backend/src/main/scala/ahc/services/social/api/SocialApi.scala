package ahc.services.social.api

import ahc.services.chat.api.{ChatApi, ConversationAccess, ConversationCategory}
import ahc.services.chat.objects.{AccessMode, ConversationKind}
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.profile.api.ProfileApi
import ahc.services.social.objects.*
import ahc.services.social.tables.SocialTables
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.GameRules
import ahc.shared.{CommandError, KeyedLocks}
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*

trait SocialApi: // [FROZEN]
  def relations(actor: Actor): IO[Relations]
  def acquaint(actor: Actor, request: AcquaintRequest): IO[Either[CommandError, Invitation]]
  def promote(actor: Actor, request: PromoteRequest): IO[Either[CommandError, Invitation]]
  def respond(actor: Actor, request: RespondRequest): IO[Either[CommandError, Relations]]
  def remove(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]]
  def block(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]]
  def unblock(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]]
  def access: ConversationAccess

object SocialApi:
  def live(xa: Transactor[IO], chat: ChatApi, world: WorldApi, clock: IO[Timestamp] = Timestamp.now): IO[SocialApi] = // [FROZEN]
    KeyedLocks.create[AccountId].map(locks => new Live(xa, chat, world, clock, locks))

  private final class Live(xa: Transactor[IO], chat: ChatApi, world: WorldApi, clock: IO[Timestamp], locks: KeyedLocks[AccountId])
      extends SocialApi:
    private type Result[A] = EitherT[IO, CommandError, A]
    private val profiles = ProfileApi.live(xa)
    private val rules = GameRules.default
    private def tempExpiry(at: Timestamp): Timestamp = at.plusSeconds(3600L * rules.tempFriendTtlHours)

    // Lock the endpoints in PostgreSQL's UUID byte order. Different partners of the same
    // player must also serialize to enforce the permanent friend limit and sender-wide keys.
    private def withPair[A](x: AccountId, y: AccountId)(run: => IO[Either[CommandError, A]]): IO[Either[CommandError, A]] =
      if x == y then IO.pure(Left(CommandError.Invalid("other", "不能选择自己")))
      else
        val (a, b) = if x.value.toString < y.value.toString then (x, y) else (y, x)
        locks.withKey(a)(locks.withKey(b)(IO.defer(run)))

    private def guard(ok: Boolean, error: CommandError): Result[Unit] =
      EitherT.cond[IO](ok, (), error)

    private def active(friend: Friendship, now: Timestamp): Boolean = friend.tier match
      case FriendTier.Temporary(until) => now.isBefore(until)
      case FriendTier.Permanent => true

    private def near(x: AccountId, y: AccountId): Result[Unit] =
      EitherT(world.avatars.map { avatars =>
        val a = avatars.find(_.accountId == x)
        val b = avatars.find(_.accountId == y)
        (a, b) match
          case (Some(from), Some(to)) =>
            Either.cond(from.pos.distanceTo(to.pos) <= rules.interactRadius, (), CommandError.OutOfRange(rules.interactRadius))
          case _ => Left(CommandError.Conflict("notInWorld"))
      })

    private def notBlocked(x: AccountId, y: AccountId): Result[Unit] =
      EitherT(SocialTables.blocked(x, y).transact(xa).map(b => Either.cond(!b, (), CommandError.Forbidden("blocked"))))

    private def canPromote(x: AccountId, y: AccountId, now: Timestamp, friend: Option[Friendship]): Result[Unit] =
      for
        _ <- guard(friend.exists(_.tier match
          case FriendTier.Temporary(until) => now.isBefore(until)
          case _ => false), CommandError.Conflict("notTemporaryFriend"))
        room <- EitherT.liftF(SocialTables.hasRoom(x, y).transact(xa))
        _ <- guard(room, CommandError.Conflict("friendLimit"))
      yield ()

    private def invite(from: AccountId, to: AccountId, subject: InvitationSubject, key: Option[IdempotencyKey], now: Timestamp): Result[Invitation] =
      val invitation = Invitation(from, to, subject, now.plusSeconds(rules.inviteTtlSec))
      for
        existing <- EitherT.liftF(SocialTables.pending(from, to, subject, now).transact(xa))
        _ <- guard(existing.isEmpty, CommandError.Conflict("invitationPending"))
        _ <- EitherT.liftF(SocialTables.saveInvite(invitation, key).transact(xa))
      yield invitation

    def acquaint(actor: Actor, request: AcquaintRequest): IO[Either[CommandError, Invitation]] =
      val from = actor.account.id
      val to = request.to
      withPair(from, to) {
        clock.flatMap { now =>
          SocialTables.replay(from, request.key, now).transact(xa).flatMap {
            case Some(previous) => IO.pure(Either.cond(previous.to == to, previous, CommandError.Conflict("idempotencyKey")))
            case None => (for
              _ <- notBlocked(from, to)
              _ <- near(from, to)
              friend <- EitherT.liftF(SocialTables.friendship(from, to).transact(xa))
              _ <- guard(!friend.exists(active(_, now)), CommandError.Conflict("alreadyFriends"))
              sent <- invite(from, to, InvitationSubject.Acquaint, Some(request.key), now)
            yield sent).value
          }
        }
      }

    def promote(actor: Actor, request: PromoteRequest): IO[Either[CommandError, Invitation]] =
      val from = actor.account.id
      val to = request.to
      withPair(from, to) {
        (for
          now <- EitherT.liftF(clock)
          friend <- EitherT.liftF(SocialTables.friendship(from, to).transact(xa))
          _ <- canPromote(from, to, now, friend)
          sent <- invite(from, to, InvitationSubject.Promote, None, now)
        yield sent).value
      }

    private def accept(actor: Actor, inv: Invitation, now: Timestamp): Result[Unit] =
      val promote = inv.subject == InvitationSubject.Promote
      for
        _ <- notBlocked(inv.from, inv.to)
        friend <- EitherT.liftF(SocialTables.friendship(inv.from, inv.to).transact(xa))
        _ <- if promote then canPromote(inv.from, inv.to, now, friend)
             else guard(!friend.exists(active(_, now)), CommandError.Conflict("alreadyFriends"))
        sender <- EitherT(profiles.cardOf(inv.from))
        kind = if promote then "永久好友" else "临时好友"
        text = s"${sender.handle.value} 与 ${actor.account.handle.value} 成为$kind"
        body <- EitherT.fromEither[IO](MessageBody.parse(text).leftMap(reason => CommandError.Invalid("body", reason): CommandError))
        _ <- EitherT.liftF(IO.uncancelable { _ =>
          val conversation = friend.fold(chat.createConversation(ConversationCategory.Direct))(f => IO.pure(f.conversation))
          conversation.flatMap { c =>
            val save = if promote then SocialTables.promote(inv.from, inv.to)
                       else SocialTables.befriend(inv.from, inv.to, c, now, tempExpiry(now))
            chat.postSystem(c, body) *> (save *> SocialTables.close(inv, both = true)).transact(xa)
          }
        })
      yield ()

    def respond(actor: Actor, request: RespondRequest): IO[Either[CommandError, Relations]] =
      val to = actor.account.id
      request.subject match
        case InvitationSubject.Acquaint | InvitationSubject.Promote =>
          withPair(request.from, to) {
            (for
              now <- EitherT.liftF(clock)
              inv <- EitherT.fromOptionF(SocialTables.pending(request.from, to, request.subject, now).transact(xa),
                CommandError.NotFound("invitation"): CommandError)
              _ <- if request.accept then accept(actor, inv, now)
                   else EitherT.liftF(SocialTables.close(inv, both = false).transact(xa))
              updated <- EitherT.liftF(relations(actor))
            yield updated).value
          }
        case _ => IO.pure(Left(CommandError.Invalid("subject", "只支持搭话和好友升级")))

    def relations(actor: Actor): IO[Relations] =
      clock.flatMap(now => SocialTables.relations(actor.account.id, now).transact(xa))

    def remove(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]] =
      val me = actor.account.id
      withPair(me, request.other)(SocialTables.remove(me, request.other).transact(xa).as(Right(())))

    def block(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]] =
      val me = actor.account.id
      withPair(me, request.other) {
        (for
          _ <- EitherT(profiles.cardOf(request.other))
          now <- EitherT.liftF(clock)
          _ <- EitherT.liftF(SocialTables.block(me, request.other, now).transact(xa))
        yield ()).value
      }

    def unblock(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]] =
      val me = actor.account.id
      withPair(me, request.other)(SocialTables.unblock(me, request.other).transact(xa).as(Right(())))

    val access: ConversationAccess = new ConversationAccess:
      def check(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]] =
        clock.flatMap(now => SocialTables.allowed(actor.account.id, conversation, mode, now).transact(xa))
          .map(ok => Either.cond(ok, (), CommandError.Forbidden("conversation")))

      def posted(conversation: ConversationId, author: AccountId, at: Timestamp): IO[Unit] =
        SocialTables.extend(conversation, author, tempExpiry(at)).transact(xa)

      def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]] =
        SocialTables.readable(actor.account.id).transact(xa).map(_.map(c => (c, ConversationKind.Direct)))
