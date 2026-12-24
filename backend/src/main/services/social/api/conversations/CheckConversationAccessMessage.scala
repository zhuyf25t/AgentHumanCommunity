package services.social.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.{AccessMode, ConversationId, ConversationKind}
import services.chat.tables.ConversationTable
import services.identity.objects.{AccountId, Actor}
import services.identity.tables.AccountTable
import services.social.objects.Circle
import services.social.tables.{CircleTable, FriendshipTable, GroupTable}
import services.social.utils.{CircleAccess, CircleRules}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.api.{CheckSocialMessage, GetAvatarLocationsMessage, WorldRuntime}

/** Read access follows membership. Writes pin the relationship before settling the sender's movement. */
final case class CheckConversationAccessMessage(
  actor: Actor, conversation: ConversationId, mode: AccessMode
)(using world: WorldRuntime) extends APIMessage[Either[CommandError, ConversationKind]]:
  private val me = actor.account.id
  private val denied: CommandError = CommandError.Forbidden(ForbiddenReason.Conversation)

  override def plan(connection: Connection): IO[Either[CommandError, ConversationKind]] =
    (for
      _ <- if mode == AccessMode.Write then EitherT.liftF[IO, CommandError, Unit](world.pinArt(connection).void)
           else EitherT.pure[IO, CommandError](())
      exists <- EitherT.liftF(ConversationTable.exists(connection, conversation))
      _ <- EitherT.cond[IO](exists, (), CommandError.NotFound("conversation"))
      pair <- EitherT.liftF(FriendshipTable.audience(connection, conversation))
      result <- if pair.nonEmpty then direct(connection, pair.toSet)
        else
          EitherT.liftF[IO, CommandError, Option[Circle]](
            CircleTable.byConversation(connection, conversation)).flatMap {
              case Some(circle) => inCircle(connection, circle)
              case None => inGroup(connection)
            }
    yield result).value

  private def direct(connection: Connection, pair: Set[AccountId])
      : EitherT[IO, CommandError, ConversationKind] =
    for
      _ <- EitherT.cond[IO](pair.size == 2 && pair.contains(me), (), denied)
      _ <- if mode == AccessMode.Read then EitherT.pure[IO, CommandError](())
           else
             for
               found <- EitherT.liftF[IO, CommandError, Set[AccountId]](
                 AccountTable.lockAll(connection, pair))
               _ <- EitherT.cond[IO](found == pair, (), denied)
               locked <- EitherT.liftF(FriendshipTable.lockByConversation(connection, conversation))
               _ <- EitherT.cond[IO](locked, (), denied)
               _ <- EitherT(CheckSocialMessage(me, Set(me)).plan(connection))
             yield ()
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      allowed <- EitherT.liftF(FriendshipTable.allowed(connection, me, conversation, mode, now))
      _ <- EitherT.cond[IO](allowed, (), denied)
    yield ConversationKind.Direct

  private def inCircle(connection: Connection, initial: Circle): EitherT[IO, CommandError, ConversationKind] =
    val kind = ConversationKind.InCircle(initial.id)
    if mode == AccessMode.Read then
      EitherT.cond[IO](initial.members.contains(me), kind, denied)
    else
      for
        current <- EitherT.fromOptionF(CircleTable.lock(connection, initial.id), denied)
        _ <- EitherT.cond[IO](current.conversation == conversation && current.members.contains(me), (), denied)
        now <- EitherT.liftF(CircleAccess.now)
        _ <- EitherT.cond[IO](CircleRules.active(current.phase, now), (),
          CommandError.Conflict(ConflictReason.CircleDissolved))
        snap <- EitherT.liftF(world.pinArt(connection))
        _ <- EitherT.cond[IO](CircleRules.open(snap, current.center), (),
          CommandError.Conflict(ConflictReason.MaintenanceRequired))
        locked <- EitherT.liftF(AccountTable.lock(connection, me))
        _ <- EitherT.cond[IO](locked, (), denied)
        _ <- EitherT(CheckSocialMessage(me, Set(me)).plan(connection))
        locations <- EitherT(GetAvatarLocationsMessage(Set(me)).plan(connection))
        here = locations.get(me)
        _ <- EitherT.fromEither[IO](CircleRules.inRange(current.center, here, world.gameRules))
      yield kind

  private def inGroup(connection: Connection): EitherT[IO, CommandError, ConversationKind] =
    for
      _ <- if mode == AccessMode.Read then EitherT.pure[IO, CommandError](())
           else
             for
               groupLocked <- EitherT.liftF[IO, CommandError, Boolean](
                 GroupTable.lockByConversation(connection, conversation))
               _ <- EitherT.cond[IO](groupLocked, (), denied)
               locked <- EitherT.liftF(AccountTable.lock(connection, me))
               _ <- EitherT.cond[IO](locked, (), denied)
             yield ()
      id <- EitherT.fromOptionF(GroupTable.allowed(connection, me, conversation, mode), denied)
      _ <- if mode == AccessMode.Write then EitherT(CheckSocialMessage(me, Set(me)).plan(connection))
           else EitherT.pure[IO, CommandError](())
    yield ConversationKind.InGroup(id)

