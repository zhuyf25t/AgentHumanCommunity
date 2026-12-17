package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import java.util.UUID
import services.agent.objects.CircleRate
import services.agent.tables.AgentSettingTable
import services.chat.objects.{ConversationCategory, ConversationId}
import services.chat.tables.ConversationTable
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.{BlockTable, CircleMemberTable, CircleTable}
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, InvitationFlow, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.*
import services.world.api.*
import services.world.objects.{AvatarView, GameRules, Location, SpendingScope}

/** 按创建者和请求键重放。首次建圈在两次位置采样之间锁齐候选账号，只向复核通过者发邀请。 */
final case class CreateCircleMessage(actor: Actor, name: ChannelName, key: IdempotencyKey)
    (using
  world: WorldRuntime,
  locks: KeyedLocks[ConversationId],
  realtime: RealtimeRuntime,
  tx: Transactions
)
  extends APIMessage[Either[CommandError, Circle]]:
  override def plan(connection: Connection): IO[Either[CommandError, Circle]] =
    val me = actor.account.id
    (for
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      _ <- CircleAccess.gate(connection, actor)
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      replay <- EitherT.liftF(CircleTable.byKey(connection, me, key))
      result <- replay match
        case Some(existing) => EitherT.rightT[IO, CommandError](existing)
        case None => prepare(connection, info.rules, snapshot)
    yield result).value

  private def candidates(avatars: List[AvatarView], center: Location, rules: GameRules): Set[AccountId] =
    avatars.collect {
      case avatar if CircleRules.inside(center, Some(avatar.location), rules) => avatar.accountId
    }.toSet

  private def prepare(connection: Connection, rules: GameRules, snapshot: ArtSnapshot)
      : EitherT[IO, CommandError, Circle] =
    val me = actor.account.id
    for
      observed <- EitherT(GetAvatarsMessage().plan(connection))
      self <- EitherT.fromOption[IO](observed.find(_.accountId == me),
        CommandError.Conflict(ConflictReason.NotInWorld): CommandError)
      ids = candidates(observed, self.location, rules) + me
      _ <- CircleAccess.lockAccounts(connection, ids)
      existing <- EitherT.liftF(CircleTable.byKey(connection, me, key))
      result <- existing match
        case Some(old) => EitherT.rightT[IO, CommandError](old)
        case None => draw(connection, self.location, ids, rules, snapshot)
    yield result

  private def quota(connection: Connection, now: Timestamp): EitherT[IO, CommandError, Unit] =
    val me = actor.account.id
    actor.via match
      case ActorKind.Human => EitherT.rightT(())
      case ActorKind.Agent =>
        for
          settings <- EitherT.liftF[IO, CommandError, services.agent.objects.AgentSettings](
            AgentSettingTable.effective(connection, me))
          limit = settings.circles
          _ <- CircleAccess.check(limit.toInt > 0, CommandError.Forbidden(ForbiddenReason.CircleDisabled))
          used <- EitherT.liftF(CircleTable.agentCreationsSinceHour(connection, me, now))
          _ <- if CircleRate.permits(limit, used.size) then EitherT.rightT[IO, CommandError](())
          else
            val until = used(used.size - limit.toInt).plusSeconds(3600)
            val delay = math.max(1L, until.toInstant.toEpochMilli - now.toInstant.toEpochMilli)
            EitherT.leftT[IO, Unit](CommandError.RateLimited(delay): CommandError)
        yield ()

  private def draw(connection: Connection, observed: Location, ids: Set[AccountId],
      rules: GameRules, snapshot: ArtSnapshot): EitherT[IO, CommandError, Circle] =
    val me = actor.account.id
    for
      now <- EitherT.liftF[IO, CommandError, Timestamp](CircleAccess.now)
      _ <- quota(connection, now)
      _ <- EitherT(CheckSocialMessage(me, ids).plan(connection))
      avatars <- EitherT(GetAvatarsMessage().plan(connection))
      self <- EitherT.fromOption[IO](avatars.find(_.accountId == me),
        CommandError.Conflict(ConflictReason.NotInWorld): CommandError)
      center = self.location
      selected = candidates(avatars, center, rules)
      _ <- CircleAccess.check(center == observed && selected.subsetOf(ids),
        CommandError.Conflict(ConflictReason.StaleWorld))
      _ <- CircleAccess.requireOpen(snapshot, center)
      others <- EitherT.liftF((selected - me).toList.sorted.filterA(to =>
        BlockTable.blocked(connection, me, to).map(!_)))
      _ <- EitherT(SpendMpMessage(me, rules.circleCreateCost, SpendingScope.InSceneOnly).plan(connection))
      conversation <- EitherT.liftF(IO(ConversationId.fromGenerated(UUID.randomUUID())))
      id <- EitherT.liftF(IO(CircleId.fromGenerated(UUID.randomUUID())))
      created = Circle(id, conversation, me, center, name,
        CirclePhase.Proposed(now.plusSeconds(GameRules.proposedSec)), List(me))
      _ <- EitherT.liftF(ConversationTable.create(connection, conversation, ConversationCategory.Circle, now))
      _ <- EitherT.liftF(CircleTable.create(connection, created, key, actor.via, now))
      inserted <- EitherT.liftF(CircleMemberTable.addMember(connection, id, me, now))
      _ <- CircleAccess.check(inserted, CommandError.Conflict(ConflictReason.AlreadyMember))
      _ <- EitherT.liftF(others.traverse_ { to =>
        val ticket = Invitation(me, to, InvitationSubject.ToCircle(id), None)
        InvitationFlow.offer(connection, ticket, now, rules)
      })
      _ <- EitherT(UpdateBodyCircleMessage(id, CircleRules.landmark(created)).plan(connection))
      _ <- CircleMembership.announce(connection, created, s"@${actor.account.handle} 创建了圈子「${name.text}」。", now)
      _ <- EitherT(SocialSignals.circle(connection, created, Set.empty))
    yield created
