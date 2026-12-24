package services.social.api

import cats.data.EitherT
import cats.effect.IO
import java.util.UUID
import services.agent.objects.CircleRate
import services.agent.tables.AgentSettingTable
import services.chat.objects.{ConversationId, ConversationKind}
import services.chat.tables.ConversationTable
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.social.objects.*
import services.social.tables.{CircleMemberTable, CircleTable}
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.*
import services.world.api.*
import services.world.objects.{GameRules, SpendingScope}

/** 锁定创建者后按幂等键重放。新圈只登记创建者，其他人到场后自行加入。 */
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
      snapshot <- EitherT.liftF[IO, CommandError, ArtSnapshot](world.pinArt(connection))
      _ <- CircleAccess.gate(connection, actor)
      _ <- EitherT(CheckSocialMessage(me).plan(connection))
      _ <- CircleAccess.lockAccounts(connection, Set(me))
      existing <- EitherT.liftF(CircleTable.byKey(connection, me, key))
      result <- existing match
        case Some(old) => EitherT.rightT[IO, CommandError](old)
        case None => draw(connection, world.gameRules, snapshot)
    yield result).value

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

  private def draw(connection: Connection, rules: GameRules, snapshot: ArtSnapshot)
      : EitherT[IO, CommandError, Circle] =
    val me = actor.account.id
    for
      now <- EitherT.liftF[IO, CommandError, Timestamp](CircleAccess.now)
      _ <- quota(connection, now)
      _ <- EitherT(CheckSocialMessage(me, Set(me)).plan(connection))
      locations <- EitherT(GetAvatarLocationsMessage(Set(me)).plan(connection))
      center <- EitherT.fromOption[IO](locations.get(me),
        CommandError.Conflict(ConflictReason.NotInWorld): CommandError)
      _ <- CircleAccess.requireOpen(snapshot, center)
      _ <- EitherT(SpendMpMessage(me, rules.circleCreateCost, SpendingScope.InSceneOnly).plan(connection))
      conversation <- EitherT.liftF(IO(ConversationId.fromGenerated(UUID.randomUUID())))
      id <- EitherT.liftF(IO(CircleId.fromGenerated(UUID.randomUUID())))
      created = Circle(id, conversation, me, center, name,
        CirclePhase.Proposed(now.plusSeconds(rules.proposedSec)), List(me))
      _ <- EitherT.liftF(ConversationTable.create(connection, conversation, ConversationKind.InCircle(id), now))
      _ <- EitherT.liftF(CircleTable.create(connection, created, key, actor.via, now))
      inserted <- EitherT.liftF(CircleMemberTable.addMember(connection, id, me, now))
      _ <- CircleAccess.check(inserted, CommandError.Conflict(ConflictReason.AlreadyMember))
      _ <- EitherT(UpdateBodyCircleMessage(id, CircleRules.landmark(created)).plan(connection))
      _ <- CircleMembership.announce(connection, created, s"@${actor.account.handle} 创建了圈子「${name.text}」。", now)
      _ <- EitherT(SocialSignals.circle(connection, created, Set.empty))
    yield created
