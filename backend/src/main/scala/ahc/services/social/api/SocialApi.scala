package ahc.services.social.api

import ahc.services.chat.api.{ChatApi, ConversationAccess, ConversationCategory}
import ahc.services.chat.objects.{AccessMode, ConversationKind, SendRequest}
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.{Actor, ActorKind}
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.profile.api.ProfileApi
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.*
import ahc.services.social.tables.{GroupTables, SocialTables}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.{BodyMode, GameRules, ShortRef, Tile}
import ahc.shared.{CommandError, KeyedLocks}
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import cats.data.EitherT
import cats.effect.{IO, Ref}
import cats.syntax.all.*
import doobie.{ConnectionIO, Transactor}
import doobie.implicits.*
import doobie.postgres.implicits.*

import io.circe.syntax.*
import io.circe.parser.decode
import java.nio.charset.StandardCharsets
import java.time.ZoneOffset
import java.util.UUID
import scala.concurrent.duration.*

trait SocialApi: // [FROZEN]
  def saveAsGroup(actor: Actor, req: SaveAsGroupRequest): IO[Either[CommandError, Group]]
  def respondGroup(actor: Actor, req: GroupRespondRequest): IO[Either[CommandError, Group]]
  def inviteGroup(actor: Actor, req: GroupInviteRequest): IO[Either[CommandError, Invitation]]
  def leaveGroup(actor: Actor, req: GroupRequest): IO[Either[CommandError, Unit]]
  def requests(actor: Actor): IO[Requests]
  def dismissMissed(actor: Actor, request: DismissMissedRequest): IO[Unit]
  def inviteCircle(actor: Actor, request: CircleInviteRequest): IO[Either[CommandError, Invitation]]
  private[ahc] def agentReceipt(id: AccountId, key: IdempotencyKey, now: Timestamp): IO[Option[(String, String)]]
  private[ahc] def rememberAgentReceipt(id: AccountId, key: IdempotencyKey, action: String, result: String, now: Timestamp): IO[Unit]
  def relations(actor: Actor): IO[Relations]
  private[ahc] def agentRelations(id: AccountId): IO[Relations]
  private[ahc] def activeCircles: IO[List[Circle]]
  def acquaint(actor: Actor, request: AcquaintRequest): IO[Either[CommandError, Invitation]]
  def promote(actor: Actor, request: PromoteRequest): IO[Either[CommandError, Invitation]]
  def respond(actor: Actor, request: RespondRequest): IO[Either[CommandError, Relations]]
  def remove(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]]
  def block(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]]
  def unblock(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]]
  def createCircle(actor: Actor, request: CircleCreateRequest): IO[Either[CommandError, Circle]]
  def respondCircle(actor: Actor, request: CircleRespondRequest): IO[Either[CommandError, Circle]]
  def joinCircle(actor: Actor, request: CircleRequest): IO[Either[CommandError, Circle]]
  def leaveCircle(actor: Actor, request: CircleRequest): IO[Either[CommandError, Unit]]
  def renameCircle(actor: Actor, request: CircleRenameRequest): IO[Either[CommandError, Circle]]
  def setOpenness(actor: Actor, request: CircleOpennessRequest): IO[Either[CommandError, Circle]]
  def nearbyCircles(actor: Actor): IO[Either[CommandError, List[Circle]]]
  def sweepCircles: IO[Unit]
  def access: ConversationAccess

object SocialApi:
  private[ahc] val proposalTtlSec = 60 // Lifetime of a new circle before its first member joins.
  val sweepInterval: FiniteDuration = 1.second // [FROZEN]
  /** 2026-12-09（所有者）：黄圈里连续 30 分钟没有成员在圈内、也没人说话，就「冷却」解散。
   *  「72 小时没人说话」的旧规则（GameRules.settledIdleExpireHours）保留：有人一直站着不说话时兜底。
   *  「没人在」的起点只记在内存里，服务器重启后重新计时。 */
  private[ahc] val coolDownSec = 30 * 60
  private[ahc] val cooledNotice = "圈里 30 分钟没人、也没人说话，圈冷却了，已解散"
  def live(xa: Transactor[IO], chat: ChatApi, world: WorldApi, clock: IO[Timestamp] = Timestamp.now,
           events: SocialEvents = SocialEvents.noop): IO[SocialApi] = // [FROZEN]
    for
      accounts <- KeyedLocks.create[AccountId]
      circles <- KeyedLocks.create[CircleId]
      scattered <- Ref.of[IO, Map[CircleId, Timestamp]](Map.empty)
      openings <- Ref.of[IO, Map[(AccountId, AccountId), Opening]](Map.empty)
      vacant <- Ref.of[IO, Map[CircleId, Timestamp]](Map.empty)
    yield new Live(xa, chat, world, clock, events, accounts, circles, scattered, openings, vacant)

  /** M6.2：搭话附带的开场白。只放内存：邀请 10 分钟就过期，重启丢失只是少一句开场白。 */
  private final case class Opening(sender: Actor, body: MessageBody, key: IdempotencyKey, until: Timestamp)

  private final class Live(xa: Transactor[IO], chat: ChatApi, world: WorldApi, clock: IO[Timestamp],
                           events: SocialEvents, locks: KeyedLocks[AccountId], circleLocks: KeyedLocks[CircleId],
                           scattered: Ref[IO, Map[CircleId, Timestamp]],
                           openings: Ref[IO, Map[(AccountId, AccountId), Opening]],
                           vacant: Ref[IO, Map[CircleId, Timestamp]])
      extends SocialApi:
    private type Result[A] = EitherT[IO, CommandError, A]
    private val profiles = ProfileApi.live(xa)
    private val groups = new PermanentGroups(xa, chat, events, clock)
    private def socialAction[A](actor: Actor)(run: => IO[Either[CommandError, A]]): IO[Either[CommandError, A]] =
      EitherT(world.checkSocial(actor.account.id)).flatMap(_ => EitherT(run)).value

    def saveAsGroup(actor: Actor, req: SaveAsGroupRequest) = socialAction(actor)(groups.save(actor, req))
    def respondGroup(actor: Actor, req: GroupRespondRequest) = groups.respond(actor, req)
    def inviteGroup(actor: Actor, req: GroupInviteRequest) = socialAction(actor)(groups.invite(actor, req))
    def leaveGroup(actor: Actor, req: GroupRequest) = groups.leave(actor, req)
    private val rules = GameRules.default
    private def tempExpiry(at: Timestamp): Timestamp = at.plusSeconds(3600L * rules.tempFriendTtlHours)

    private def publishSafely(publish: => IO[Unit]): IO[Unit] =
      IO.defer(publish).handleErrorWith(error => IO.println(s"社交实时事件发布失败（${error.getClass.getSimpleName}）").attempt.void)

    private def invitationSent(inv: Invitation): IO[Unit] =
      publishSafely(events.publish(Set(inv.from, inv.to), SocialEvent.InvitationSent(inv)))

    private def invitationClosed(inv: Invitation, accepted: Boolean): IO[Unit] =
      publishSafely(events.publish(Set(inv.from, inv.to), SocialEvent.InvitationClosed(inv, accepted)))

    private def friendshipChanged(a: AccountId, b: AccountId): IO[Unit] =
      publishSafely(events.publish(Set(a, b), SocialEvent.FriendshipChanged(a, b)))

    private def circleChanged(circle: Circle, departed: Set[AccountId] = Set.empty): IO[Unit] =
      publishSafely {
        world.avatars.flatMap { online =>
          val viewers = online.iterator.collect {
            case avatar if world.visible(avatar.tile)(circle.center) => avatar.accountId
          }.toSet
          events.publish(circle.members.toSet ++ viewers ++ departed, SocialEvent.CircleChanged(circle))
        }
      }

    private def selfChanged(account: AccountId): IO[Unit] =
      publishSafely(events.selfChanged(account))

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
            Either.cond(from.tile.distanceTo(to.tile) <= rules.interactRadius, (), CommandError.OutOfRange(rules.interactRadius))
          case _ => Left(CommandError.Conflict("notInWorld"))
      })

    private def notBlocked(x: AccountId, y: AccountId): Result[Unit] =
      EitherT(SocialTables.blocked(x, y).transact(xa).map(b => Either.cond(!b, (), CommandError.Forbidden("blocked"))))

    private def canPromote(x: AccountId, y: AccountId, now: Timestamp, friend: Option[Friendship]): Result[Unit] =
      for
        _ <- guard(friend.exists(_.tier match
          case FriendTier.Temporary(until) => now.isBefore(until)
          case _ => false), CommandError.Conflict("notTemporaryFriend"))
        _ <- guard(friend.flatMap(_.progress).exists(p => p.mine >= p.needed && p.theirs >= p.needed),
          CommandError.Conflict("notEligible"))
        room <- EitherT.liftF(SocialTables.hasRoom(x, y).transact(xa))
        _ <- guard(room, CommandError.Conflict("friendLimit"))
      yield ()

    private def refresh(id: AccountId, now: Timestamp): IO[Unit] =
      SocialTables.refreshInbox(id, now).transact(xa).flatMap(_.traverse_(invitationSent))

    def requests(actor: Actor): IO[Requests] =
      val id = actor.account.id
      for
        now <- clock
        snapshot <- (for
          promoted <- SocialTables.refreshInbox(id, now)
          data <- SocialTables.inbox(id, now)
        yield (promoted, data)).transact(xa)
        (promoted, data) = snapshot
        _ <- promoted.traverse_(invitationSent)
        (pending, missed, queued) = data
        avatars <- world.avatars
        positions = avatars.map(a => a.accountId -> a.tile).toMap
        visible = positions.get(id).fold(Set.empty[Tile])(world.visible)
      yield Requests(pending, missed.map((i, expired) =>
        MissedRequest(i, expired, positions.get(i.from).exists(visible))), queued)

    def dismissMissed(actor: Actor, request: DismissMissedRequest): IO[Unit] =
      SocialTables.dismiss(actor.account.id, request).transact(xa)

    def agentReceipt(id: AccountId, key: IdempotencyKey, now: Timestamp) =
      SocialTables.receipt(id, "agent.act", key, now).transact(xa)
    def rememberAgentReceipt(id: AccountId, key: IdempotencyKey, action: String, result: String, now: Timestamp) =
      SocialTables.remember(id, "agent.act", key, action, result, now).transact(xa)

    private def replay(from: AccountId, scope: String, key: IdempotencyKey, action: String, now: Timestamp)
                      (create: => Result[Invitation]): IO[Either[CommandError, Invitation]] =
      SocialTables.receipt(from, scope, key, now).transact(xa).flatMap {
        case Some((previous, _)) if previous != action => IO.pure(Left(CommandError.Conflict("idempotencyKey")))
        case Some((_, result)) => IO.fromEither(decode[Invitation](result)).map(Right(_))
        case None => IO.uncancelable(_ => create.value)
      }

    private def invite(from: AccountId, to: AccountId, subject: InvitationSubject, key: Option[IdempotencyKey], now: Timestamp): Result[Invitation] =
      val invitation = Invitation(from, to, subject, None)
      for
        _ <- EitherT.liftF(refresh(to, now))
        existing <- EitherT.liftF(SocialTables.pending(from, to, subject, now, includeQueued = true).transact(xa))
        result <- existing match
          // M6.2：人和 Agent 共用一个账号，对同一个人重复搭话时返回已有的那份，不报错、不再扣 MP。
          case Some(prior) if subject == InvitationSubject.Acquaint => EitherT.rightT[IO, CommandError](prior)
          case Some(_) => EitherT.leftT[IO, Invitation](CommandError.Conflict("invitationPending"): CommandError)
          case None => fresh(from, to, subject, key, now, invitation)
      yield result

    private def fresh(from: AccountId, to: AccountId, subject: InvitationSubject, key: Option[IdempotencyKey], now: Timestamp,
                      invitation: Invitation): Result[Invitation] =
      for
        _ <- if subject == InvitationSubject.Acquaint then EitherT(world.spend(from, rules.acquaintCost)).void
             else EitherT.rightT[IO, CommandError](())
        saved <- EitherT.liftF((for
          result <- SocialTables.saveInvite(invitation, key, now)
          _ <- key.traverse_(k => SocialTables.remember(from, "acquaint", k, to.value.toString, result._1.asJson.noSpaces, now))
        yield result).transact(xa))
        _ <- EitherT.liftF(selfChanged(from).whenA(subject == InvitationSubject.Acquaint))
        _ <- EitherT.liftF(saved._2.traverse_(invitationSent))
      yield saved._1

    def acquaint(actor: Actor, request: AcquaintRequest): IO[Either[CommandError, Invitation]] = socialAction(actor) {
      val from = actor.account.id
      val to = request.to
      withPair(from, to) {
        clock.flatMap { now =>
          replay(from, "acquaint", request.key, to.value.toString, now) {
            for
              _ <- notBlocked(from, to)
              _ <- near(from, to)
              friend <- EitherT.liftF(SocialTables.friendship(from, to).transact(xa))
              _ <- guard(!friend.exists(active(_, now)), CommandError.Conflict("alreadyFriends"))
              reverse <- EitherT.liftF(SocialTables.pending(to, from, InvitationSubject.Acquaint, now, includeQueued = true).transact(xa))
              _ <- EitherT.liftF(keepOpening(actor, to, request, now))
              sent <- reverse match
                case None => invite(from, to, InvitationSubject.Acquaint, Some(request.key), now)
                case Some(first) =>
                  val second = Invitation(from, to, InvitationSubject.Acquaint, Some(now.plusSeconds(rules.inviteTtlSec)))
                  for
                    _ <- EitherT(world.spend(from, rules.acquaintCost))
                    _ <- accept(actor, first, now, SocialTables.remember(from, "acquaint", request.key, to.value.toString, second.asJson.noSpaces, now))
                    _ <- EitherT.liftF(selfChanged(from) *> invitationClosed(first, true) *> invitationClosed(second, true) *>
                      friendshipChanged(from, to) *> refresh(from, now) *> refresh(to, now))
                  yield second
            yield sent
          }
        }
      }
    }

    private def keepOpening(actor: Actor, to: AccountId, request: AcquaintRequest, now: Timestamp): IO[Unit] =
      request.opening.traverse_ { body =>
        val key = IdempotencyKey(UUID.nameUUIDFromBytes(("opening:" + request.key.value).getBytes(StandardCharsets.UTF_8)))
        // 排队中的邀请可能晚于 10 分钟才放出来，所以开场白留一天；送达、拒绝或过期时清掉。
        openings.update(_.filter((_, o) => now.isBefore(o.until))
          .updated((actor.account.id, to), Opening(actor, body, key, now.plusSeconds(86400))))
      }

    private def deliverOpenings(a: AccountId, b: AccountId, conversation: ConversationId, now: Timestamp): IO[Unit] =
      openings.modify { all =>
        val due = List(all.get((a, b)), all.get((b, a))).flatten.filter(o => now.isBefore(o.until))
        (all - ((a, b)) - ((b, a)), due)
      }.flatMap(_.traverse_ { o =>
        chat.send(o.sender, SendRequest(conversation, o.body, o.key)).attempt.void
      })

    def promote(actor: Actor, request: PromoteRequest): IO[Either[CommandError, Invitation]] = socialAction(actor) {
      val from = actor.account.id
      val to = request.to
      if actor.via != ActorKind.Human then IO.pure(Left(CommandError.Forbidden("humanOnly")))
      else withPair(from, to) {
        (for
          now <- EitherT.liftF(clock)
          friend <- EitherT.liftF(SocialTables.friendship(from, to).transact(xa))
          _ <- canPromote(from, to, now, friend)
          sent <- invite(from, to, InvitationSubject.Promote, None, now)
        yield sent).value
      }
    }

    private def accept(actor: Actor, inv: Invitation, now: Timestamp, receipt: ConnectionIO[Unit] = ().pure[ConnectionIO]): Result[Unit] =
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
            (save *> SocialTables.close(inv, both = true) *> receipt).transact(xa) *>
              chat.postSystem(c, body) *>
              deliverOpenings(inv.from, inv.to, c, now).whenA(!promote)
          }
        })
      yield ()

    def respond(actor: Actor, request: RespondRequest): IO[Either[CommandError, Relations]] =
      val to = actor.account.id
      request.subject match
        case InvitationSubject.Promote if actor.via != ActorKind.Human => IO.pure(Left(CommandError.Forbidden("humanOnly")))
        case InvitationSubject.Acquaint | InvitationSubject.Promote =>
          withPair(request.from, to) {
            (for
              now <- EitherT.liftF(clock)
              inv <- EitherT.fromOptionF(SocialTables.pending(request.from, to, request.subject, now).transact(xa),
                CommandError.NotFound("invitation"): CommandError)
              _ <- if request.accept then accept(actor, inv, now)
                   else EitherT.liftF(SocialTables.close(inv, both = false).transact(xa) *> openings.update(_ - ((inv.from, inv.to))))
              _ <- EitherT.liftF(invitationClosed(inv, request.accept))
              _ <- EitherT.liftF(friendshipChanged(inv.from, inv.to).whenA(request.accept))
              _ <- EitherT.liftF(refresh(to, now) *> refresh(request.from, now))
              updated <- EitherT.liftF(relations(actor))
            yield updated).value
          }
        case _ => IO.pure(Left(CommandError.Invalid("subject", "只支持搭话和好友升级")))

    def relations(actor: Actor): IO[Relations] = agentRelations(actor.account.id)
    def agentRelations(id: AccountId): IO[Relations] = clock.flatMap(now => SocialTables.relations(id, now).transact(xa))
    def activeCircles: IO[List[Circle]] = SocialTables.liveCircles.transact(xa).map(_.map(_._1))

    def remove(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]] =
      val me = actor.account.id
      val other = request.other
      withPair(me, other) {
        (for
          friend <- SocialTables.friendship(me, other)
          _ <- SocialTables.remove(me, other)
        yield friend.isDefined).transact(xa).flatMap { removed =>
          friendshipChanged(me, other).whenA(removed).as(Right(()))
        }
      }

    def block(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]] =
      val me = actor.account.id
      val other = request.other
      withPair(me, other) {
        (for
          _ <- EitherT(profiles.cardOf(other))
          now <- EitherT.liftF(clock)
          removed <- EitherT.liftF {
            // Circle responses and sweep can also delete invitations. Lock these rows
            // before reading them so only the command that deletes them publishes.
            val expiresAfter = now.instant.atOffset(ZoneOffset.UTC)
            val lockInvites = sql"""SELECT 1 FROM invitations WHERE (expires_at IS NULL OR expires_at > $expiresAfter)
                     AND ((from_id = ${me.value} AND to_id = ${other.value})
                       OR (from_id = ${other.value} AND to_id = ${me.value}))
                     ORDER BY from_id, to_id, subject, subject_id FOR UPDATE""".query[Int].to[List].void
            (for
              _ <- lockInvites
              before <- SocialTables.relations(me, now)
              friend <- SocialTables.friendship(me, other)
              _ <- SocialTables.block(me, other, now)
            yield (before.incoming.filter(_.from == other) ++ before.outgoing.filter(_.to == other), friend.isDefined))
              .transact(xa)
          }
          (closed, friendshipRemoved) = removed
          _ <- EitherT.liftF(closed.traverse_(invitationClosed(_, accepted = false)))
          _ <- EitherT.liftF(friendshipChanged(me, other).whenA(friendshipRemoved) *> refresh(me, now) *> refresh(other, now))
        yield ()).value
      }

    def unblock(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]] =
      val me = actor.account.id
      withPair(me, request.other)(SocialTables.unblock(me, request.other).transact(xa).as(Right(())))

    private val notInWorld = CommandError.Conflict("notInWorld")
    private val noCircle = CommandError.NotFound("circle")
    private final case class CircleChanges(notices: List[String], closed: Option[(Invitation, Boolean)] = None)
    private type CircleEdit = EitherT[ConnectionIO, CommandError, CircleChanges]

    private def inRange(circle: Circle, pos: Option[Tile]): Either[CommandError, Unit] =
      pos.toRight(notInWorld).flatMap { p =>
        Either.cond(p.distanceTo(circle.center) <= rules.circleRadius, (), CommandError.OutOfRange(rules.circleRadius))
      }

    private def announcement(c: ConversationId, text: String): IO[Unit] =
      IO.fromEither(MessageBody.parse(text).leftMap(IllegalStateException(_))).flatMap(chat.postSystem(c, _)).void

    def createCircle(actor: Actor, request: CircleCreateRequest): IO[Either[CommandError, Circle]] = socialAction(actor) {
      val me = actor.account.id
      locks.withKey(me) {
        SocialTables.circleByKey(me, request.key).transact(xa).flatMap {
          case Some(existing) => IO.pure(Right(existing))
          case None => (for
            online <- EitherT.liftF(world.avatars)
            creator <- EitherT.fromOption[IO](online.find(_.accountId == me), notInWorld: CommandError)
            center = creator.tile
            recipients = online.collect {
              case avatar if avatar.accountId != me && avatar.tile.distanceTo(center) <= rules.circleRadius => avatar.accountId
            }
            now <- EitherT.liftF(clock)
            id <- EitherT.liftF(IO(CircleId(UUID.randomUUID())))
            circle <- EitherT(circleLocks.withKey(id) { IO.uncancelable { _ =>
              (for
                _ <- EitherT(world.spend(me, rules.circleCreateCost))
                conversation <- EitherT.liftF(chat.createConversation(ConversationCategory.Circle))
                result = Circle(id, conversation, me, center, request.name, CirclePhase.Proposed(now.plusSeconds(SocialApi.proposalTtlSec)), List(me))
                saved <- EitherT.liftF {
                  (for
                    _ <- SocialTables.createCircle(result, request.key, now)
                    published <- recipients.sortBy(_.value.toString).traverse { recipient =>
                      SocialTables.blocked(me, recipient).flatMap {
                        case true => List.empty[Invitation].pure[ConnectionIO]
                        case false => SocialTables.saveInvite(Invitation(me, recipient, InvitationSubject.ToCircle(id), None), None, now).map(_._2)
                      }
                    }
                    stored <- SocialTables.lockCircle(id)
                  yield (stored.getOrElse(throw IllegalStateException("新建的圈不存在")), published.flatten)).transact(xa)
                }
                (created, invitations) = saved
                _ <- EitherT.liftF(announcement(conversation, s"${actor.account.handle.value} 画了一个圈「${request.name.value}」"))
                _ <- EitherT.liftF(selfChanged(me))
                _ <- EitherT.liftF(invitations.traverse_(invitationSent))
                _ <- EitherT.liftF(circleChanged(created))
              yield created).value
            } })
          yield circle).value
        }
      }
    }

    // Serialize post-commit announcements in the same order as the changes. The DB row
    // lock, not this in-process lock, is what protects the phase and member transaction.
    private def editCircle(id: CircleId)(edit: (Circle, Timestamp) => CircleEdit): IO[Either[CommandError, Circle]] =
      circleLocks.withKey(id) {
        IO.uncancelable { _ =>
          clock.flatMap { now =>
            val update = for
              circle <- EitherT.fromOptionF(SocialTables.lockCircle(id), noCircle: CommandError)
              changes <- edit(circle, now)
              updated <- EitherT.fromOptionF(SocialTables.lockCircle(id), noCircle: CommandError)
            yield (circle, updated, changes)
            update.value.transact(xa).flatMap(_.traverse { (previous, circle, changes) =>
              val clear = if circle.phase == CirclePhase.Dissolved then scattered.update(_ - id) else IO.unit
              val departed = previous.members.toSet -- circle.members
              clear *>
                changes.notices.traverse_(announcement(circle.conversation, _)) *>
                changes.closed.traverse_ { (inv, accepted) => invitationClosed(inv, accepted) } *>
                circleChanged(circle, departed).whenA(changes.notices.nonEmpty).as(circle)
            })
          }
        }
      }

    def inviteCircle(actor: Actor, request: CircleInviteRequest): IO[Either[CommandError, Invitation]] = socialAction(actor) {
      val from = actor.account.id
      val to = request.to
      val action = s"${request.circle.value}:${to.value}"
      withPair(from, to) {
        clock.flatMap(now => replay(from, "circle/invite", request.key, action, now) {
          EitherT(circleLocks.withKey(request.circle) {
            world.avatars.flatMap { online =>
              val seen = online.find(_.accountId == from).exists(a =>
                online.exists(b => b.accountId == to && world.visible(a.tile)(b.tile)))
              val write = for
                c <- EitherT.fromOptionF(SocialTables.lockCircle(request.circle), noCircle: CommandError)
                _ <- EitherT.cond[ConnectionIO](c.members.contains(from), (), CommandError.Forbidden("not a member"): CommandError)
                open = c.phase match
                  case CirclePhase.Forming(_) | CirclePhase.Settled(Openness.Open) => true
                  case CirclePhase.Settled(Openness.Closed) => c.creator == from
                  case _ => false
                _ <- EitherT.cond[ConnectionIO](open, (), CommandError.Forbidden("closed circle"): CommandError)
                _ <- EitherT.cond[ConnectionIO](seen, (), CommandError.OutOfRange(rules.visionRadius): CommandError)
                blocked <- EitherT.liftF(SocialTables.blocked(from, to))
                _ <- EitherT.cond[ConnectionIO](!blocked, (), CommandError.Forbidden("blocked"): CommandError)
                _ <- EitherT.cond[ConnectionIO](!c.members.contains(to), (), CommandError.Conflict("alreadyMember"): CommandError)
                duplicate <- EitherT.liftF(SocialTables.hasCircleRequest(c.id, to))
                _ <- EitherT.cond[ConnectionIO](!duplicate, (), CommandError.Conflict("invitationPending"): CommandError)
                result <- EitherT.liftF(SocialTables.saveInvite(Invitation(from, to, InvitationSubject.ToCircle(c.id), None), Some(request.key), now))
                _ <- EitherT.liftF(SocialTables.remember(from, "circle/invite", request.key, action, result._1.asJson.noSpaces, now))
              yield result
              write.value.transact(xa).flatMap(_.traverse((invitation, delivered) => delivered.traverse_(invitationSent).as(invitation)))
            }
          })
        })
      }
    }

    private def enterCircle(circle: Circle, me: AccountId, now: Timestamp): ConnectionIO[Unit] =
      val advance = circle.phase match
        case CirclePhase.Proposed(_) => SocialTables.setPhase(circle.id, CirclePhase.Forming(now.plusSeconds(rules.formingSec)), now)
        case _ => ().pure[ConnectionIO]
      SocialTables.addMember(circle.id, me, now) *> advance

    private def stay(id: AccountId, circle: Circle): IO[Unit] =
      world.bodyCircle(circle.id.value, Some((circle.center, circle.phase == CirclePhase.Settled(Openness.Open)))) *>
        world.setBody(id, BodyMode.Stay(ShortRef.from(circle.id.value)), None, Some(circle.id.value)).void

    def respondCircle(actor: Actor, request: CircleRespondRequest): IO[Either[CommandError, Circle]] =
      val me = actor.account.id
      world.selfStatus(me).flatMap { status =>
        val agent = actor.via == ActorKind.Agent
        editCircle(request.circle) { (circle, now) =>
          for
            _ <- EitherT.cond[ConnectionIO](circle.phase != CirclePhase.Dissolved, (), CommandError.NotFound("invitation"): CommandError)
            inv <- EitherT.fromOptionF(SocialTables.relations(me, now).map(_.incoming.find(
              _.subject == InvitationSubject.ToCircle(circle.id))), CommandError.NotFound("invitation"): CommandError)
            consumed <- EitherT.liftF(SocialTables.consumeCircleInvitation(circle.id, me, now))
            _ <- EitherT.cond[ConnectionIO](consumed, (), CommandError.NotFound("invitation"): CommandError)
            present = status.exists(_.avatar.tile.distanceTo(circle.center) <= rules.circleRadius)
            notices <- if !request.accept || circle.members.contains(me) then EitherT.rightT[ConnectionIO, CommandError](List.empty[String])
                       else if present then EitherT.liftF(enterCircle(circle, me, now).as(List(s"${actor.account.handle.value} 加入了圈")))
                       else EitherT.liftF(SocialTables.awaitEntry(circle.id, inv, agent).as(List.empty[String]))
          yield CircleChanges(notices, Some((inv, request.accept)))
        }.flatTap(_.traverse_ { c =>
          val move = if !agent || !request.accept then IO.unit
            else if c.members.contains(me) then stay(me, c)
            else travel(me, c.center)
          move *> clock.flatMap(refresh(me, _))
        })
      }

    private def travel(id: AccountId, center: Tile): IO[Unit] =
      world.circleDestination(id, center).flatMap(_.traverse_(tile => world.setBody(id, BodyMode.GoTo(tile), None, None).void))

    private def admitArrivals(positions: Map[AccountId, Tile]): IO[Unit] =
      SocialTables.arrivals.transact(xa).flatMap(_.traverse_ { (cid, id, agent, center) =>
        positions.get(id) match
          case Some(here) if here.distanceTo(center) <= rules.circleRadius =>
            profiles.cardOf(id).flatMap(_.traverse_ { card =>
              editCircle(cid) { (circle, at) => for
                active <- EitherT.liftF(SocialTables.consumeArrival(cid, id))
                _ <- EitherT.cond[ConnectionIO](active && circle.phase != CirclePhase.Dissolved && !circle.members.contains(id),
                  (), CommandError.Conflict("closed arrival"): CommandError)
                _ <- EitherT.liftF(enterCircle(circle, id, at))
              yield CircleChanges(List(s"${card.handle.value} 加入了圈")) }
                .flatMap(_.traverse_(c => stay(id, c).whenA(agent)))
            })
          case Some(_) if agent => world.bodyMode(id).flatMap(mode => travel(id, center).whenA(mode == BodyMode.Idle))
          case _ => IO.unit
      })

    def joinCircle(actor: Actor, request: CircleRequest): IO[Either[CommandError, Circle]] = socialAction(actor) {
      val me = actor.account.id
      world.avatars.flatMap { online =>
        val position = online.find(_.accountId == me).map(_.tile)
        editCircle(request.circle) { (circle, now) =>
          for
            _ <- EitherT.cond[ConnectionIO](circle.phase == CirclePhase.Settled(Openness.Open), (), CommandError.Forbidden("circleClosed"): CommandError)
            _ <- EitherT.fromEither[ConnectionIO](inRange(circle, position))
            _ <- EitherT.cond[ConnectionIO](!circle.members.contains(me), (), CommandError.Conflict("alreadyMember"): CommandError)
            _ <- EitherT.liftF(SocialTables.addMember(circle.id, me, now) *> SocialTables.consumeArrival(circle.id, me))
            _ <- EitherT.liftF(SocialTables.consumeCircleInvitation(circle.id, me, now))
          yield CircleChanges(List(s"${actor.account.handle.value} 加入了圈"))
        }
      }
    }

    def leaveCircle(actor: Actor, request: CircleRequest): IO[Either[CommandError, Unit]] =
      val me = actor.account.id
      editCircle(request.circle) { (circle, now) =>
        val dissolve = circle.phase != CirclePhase.Dissolved && circle.members.size == 1
        for
          _ <- EitherT.cond[ConnectionIO](circle.members.contains(me), (), CommandError.Conflict("notMember"): CommandError)
          _ <- EitherT.liftF(SocialTables.removeMember(circle.id, me))
          _ <- EitherT.liftF(SocialTables.setPhase(circle.id, CirclePhase.Dissolved, now).whenA(dissolve))
        yield CircleChanges(List(s"${actor.account.handle.value} 离开了圈") ++ Option.when(dissolve)("圈已消散"))
      }.map(_.void)

    def renameCircle(actor: Actor, request: CircleRenameRequest): IO[Either[CommandError, Circle]] =
      editCircle(request.circle) { (circle, _) =>
        for
          _ <- EitherT.cond[ConnectionIO](circle.creator == actor.account.id, (), CommandError.Forbidden("notCreator"): CommandError)
          _ <- EitherT.cond[ConnectionIO](circle.phase != CirclePhase.Dissolved, (), CommandError.Conflict("circleDissolved"): CommandError)
          _ <- EitherT.liftF(SocialTables.rename(circle.id, request.name))
        yield CircleChanges(List(s"${actor.account.handle.value} 把圈改名为「${request.name.value}」"))
      }

    def setOpenness(actor: Actor, request: CircleOpennessRequest): IO[Either[CommandError, Circle]] =
      editCircle(request.circle) { (circle, now) =>
        for
          _ <- EitherT.cond[ConnectionIO](circle.creator == actor.account.id, (), CommandError.Forbidden("notCreator"): CommandError)
          _ <- EitherT.cond[ConnectionIO](circle.phase.isInstanceOf[CirclePhase.Settled], (), CommandError.Conflict("notSettled"): CommandError)
          _ <- EitherT.liftF(SocialTables.setPhase(circle.id, CirclePhase.Settled(request.openness), now))
        yield CircleChanges(List(if request.openness == Openness.Open then "圈已设为开放" else "圈已设为不开放"))
      }

    def nearbyCircles(actor: Actor): IO[Either[CommandError, List[Circle]]] =
      (for
        online <- EitherT.liftF(world.avatars)
        viewer <- EitherT.fromOption[IO](online.find(_.accountId == actor.account.id).map(_.tile), notInWorld: CommandError)
        circles <- EitherT.liftF(SocialTables.liveCircles.transact(xa))
        visible = world.visible(viewer)
      yield circles.map(_._1).filter(c => visible(c.center))
        .sortBy(c => (viewer.distanceTo(c.center), c.id.value.toString))).value

    // Return the new phase, if any, and the next continuous-scatter start time.
    private def advance(circle: Circle, now: Timestamp, positions: Map[AccountId, Tile],
                        since: Option[Timestamp], idle: Boolean): (Option[CirclePhase], Option[Timestamp]) =
      circle.phase match
        case CirclePhase.Proposed(expiry) =>
          (Option.when(!now.isBefore(expiry))(CirclePhase.Dissolved), None)
        case CirclePhase.Forming(deadline) =>
          val present = circle.members.count(id => positions.get(id).exists(_.distanceTo(circle.center) <= rules.circleRadius))
          if !now.isBefore(deadline) then
            val phase = if present >= rules.settleQuorum then CirclePhase.Settled(Openness.Closed) else CirclePhase.Dissolved
            (Some(phase), None)
          else if present >= 2 then (None, None)
          else
            val start = since.getOrElse(now)
            if now.isBefore(start.plusSeconds(rules.scatterGraceSec)) then (None, Some(start))
            else (Some(CirclePhase.Dissolved), None)
        case CirclePhase.Settled(_) => (Option.when(idle)(CirclePhase.Dissolved), None)
        case CirclePhase.Dissolved  => (None, None)

    def sweepCircles: IO[Unit] =
      for
        now <- clock
        online <- world.avatars
        positions = online.iterator.map(v => v.accountId -> v.tile).toMap
        _ <- admitArrivals(positions)
        live <- SocialTables.liveCircles.transact(xa)
        settled = live.collect { case (circle, _) if circle.phase.isInstanceOf[CirclePhase.Settled] => circle.conversation }
        last <- if settled.isEmpty then IO.pure(Map.empty[ConversationId, Timestamp]) else chat.lastMessageAt(settled)
        cutoff = now.plusSeconds(-3600L * rules.settledIdleExpireHours)
        coolCutoff = now.plusSeconds(-coolDownSec.toLong)
        vacancy <- vacant.get
        // 黄圈里有没有成员站在圈内：没有就记下「从什么时候起没人」，有人回来就清掉。
        emptySince = live.collect { case (circle, _) if circle.phase.isInstanceOf[CirclePhase.Settled] &&
            !circle.members.exists(m => positions.get(m).exists(_.distanceTo(circle.center) <= rules.circleRadius)) =>
          circle.id -> vacancy.getOrElse(circle.id, now) }.toMap
        _ <- vacant.set(emptySince)
        _ <- live.traverse_ { (observed, created) =>
          val id = observed.id
          val c = observed.conversation
          val settledNow = observed.phase.isInstanceOf[CirclePhase.Settled]
          val quiet = (at: Timestamp) => !cutoff.isBefore(at)
          val coolQuiet = (at: Timestamp) => emptySince.get(id).exists(since => !coolCutoff.isBefore(since)) && !coolCutoff.isBefore(at)
          val lastAt = last.getOrElse(c, created)
          val mayBeIdle = settledNow && (quiet(lastAt) || coolQuiet(lastAt))
          circleLocks.withKey(id) { IO.uncancelable { _ =>
            for
              // A concurrent join, rename or message may have refreshed an idle candidate since the batch read.
              latest <- if mayBeIdle then chat.lastMessageAt(List(c)).map(_.getOrElse(c, created)) else IO.pure(lastAt)
              idle = mayBeIdle && (quiet(latest) || coolQuiet(latest))
              cooled = idle && !quiet(latest)
              since <- scattered.get.map(_.get(id))
              decision <- SocialTables.lockCircle(id).flatMap {
                case None => (Option.empty[Circle], Option.empty[Timestamp]).pure[ConnectionIO]
                case Some(current) =>
                  val (phase, start) = advance(current, now, positions, since, idle)
                  phase.traverse { next =>
                    SocialTables.setPhase(id, next, now) *> SocialTables.lockCircle(id)
                  }.map(updated => (updated.flatten, start))
              }.transact(xa)
              (changed, start) = decision
              _ <- scattered.update(_.updatedWith(id)(_ => start))
              _ <- changed.traverse_ { circle =>
                val announce = circle.phase match
                  case CirclePhase.Dissolved => announcement(c, if cooled then cooledNotice else "圈已消散")
                  case CirclePhase.Settled(_) => announcement(c, "圈凝固为黄圈")
                  case _ => IO.unit
                announce *> circleChanged(circle)
              }
            yield ()
          } }
        }
        _ <- groups.sweep(now)
        recipients <- SocialTables.inboxWork(now).transact(xa)
        _ <- recipients.traverse_(refresh(_, now))
        _ <- SocialTables.clearOld(now).transact(xa)
      yield ()

    val access: ConversationAccess = new ConversationAccess:
      def check(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]] =
        if mode == AccessMode.Read then checkAccess(actor, conversation, mode)
        else socialAction(actor)(checkAccess(actor, conversation, mode))

      private def checkAccess(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]] =
        val me = actor.account.id
        SocialTables.circleByConversation(conversation).transact(xa).flatMap {
          case Some(found) =>
            // A newly committed circle already appears in nearby/relations. Wait for its
            // initial system message before allowing a racing player to append or read.
            circleLocks.withKey(found.id) {
              SocialTables.circleByConversation(conversation).transact(xa).flatMap {
                case Some(circle) if circle.members.contains(me) =>
                  if mode == AccessMode.Read then IO.pure(Right(()))
                  else if circle.phase == CirclePhase.Dissolved then IO.pure(Left(CommandError.Conflict("circleDissolved")))
                  else world.avatars.map(online => inRange(circle, online.find(_.accountId == me).map(_.tile)))
                case _ => IO.pure(Left(CommandError.Forbidden("conversation")))
              }
            }
          case None =>
            clock.flatMap(now => SocialTables.allowed(me, conversation, mode, now).transact(xa))
              .map(ok => Either.cond(ok, (), CommandError.Forbidden("conversation")))
        }

      def charge(actor: Actor, conversation: ConversationId): IO[Either[CommandError, Unit]] =
        chargeWithNotification(actor, conversation).flatMap(_.traverse(notification => notification))

      override private[ahc] def chargeWithNotification(actor: Actor, conversation: ConversationId): IO[Either[CommandError, IO[Unit]]] =
        val account = actor.account.id
        world.spend(account, rules.messageCost).flatMap {
          case Left(CommandError.Conflict("notInWorld")) =>
            GroupTables.isActiveChat(conversation).transact(xa).flatMap {
              case true => world.spendGroupMessage(account, rules.messageCost).map(_.map(_ => selfChanged(account)))
              case false => IO.pure(Left(notInWorld))
            }
          case result => IO.pure(result.map(_ => selfChanged(account)))
        }

      def posted(conversation: ConversationId, author: AccountId, at: Timestamp): IO[Unit] =
        SocialTables.extend(conversation, author, tempExpiry(at)).transact(xa)

      def audience(conversation: ConversationId): IO[List[AccountId]] =
        SocialTables.audience(conversation).transact(xa)

      def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]] =
        val me = actor.account.id
        (for
          direct <- SocialTables.readable(me)
          circles <- SocialTables.readableCircles(me)
          groups <- GroupTables.forMember(me)
        yield direct.map(c => (c, ConversationKind.Direct)) ++ circles ++ groups.collect {
          case g if g.phase == GroupPhase.Active || g.phase == GroupPhase.Dissolved => (g.conversation, ConversationKind.InGroup(g.id))
        }).transact(xa)
