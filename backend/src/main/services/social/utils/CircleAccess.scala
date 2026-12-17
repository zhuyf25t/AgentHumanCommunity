package services.social.utils

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, Actor, ActorKind}
import services.identity.tables.AccountTable
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.social.objects.{Circle, CircleId}
import services.social.tables.CircleTable
import services.system.api.Connection
import services.system.objects.{ArtSnapshot, CommandError, ConflictReason, Timestamp}
import services.world.api.{GetWorldSightMessage, WorldRuntime}
import services.world.objects.{Location, WorldSight}

private[social] object CircleAccess:
  private[social] def now: IO[Timestamp] = IO.realTimeInstant.map(Timestamp.fromInstant)

  private[social] def check(condition: Boolean, error: => CommandError): EitherT[IO, CommandError, Unit] =
    EitherT.cond[IO](condition, (), error)

  private[social] def gate(connection: Connection, actor: Actor)(using
      realtime: RealtimeRuntime): EitherT[IO, CommandError, Unit] =
    actor.via match
      case ActorKind.Human => EitherT.rightT(())
      case ActorKind.Agent =>
        EitherT(GateMessage(actor.account.id).plan(connection)).flatMap(g =>
          check(g.blockers.isEmpty, CommandError.Paused(g.blockers)))

  private[social] def lock(connection: Connection, id: CircleId): EitherT[IO, CommandError, Circle] =
    EitherT.fromOptionF(CircleTable.lock(connection, id), CommandError.NotFound("circle"))

  private[social] def lockAccounts(connection: Connection, ids: Set[AccountId])
      : EitherT[IO, CommandError, Unit] =
    EitherT.liftF[IO, CommandError, Set[AccountId]](AccountTable.lockAll(connection, ids))
      .flatMap(found => check(found == ids, CommandError.NotFound("account")))

  private[social] def requireOpen(snapshot: ArtSnapshot, center: Location)
      : EitherT[IO, CommandError, Unit] =
    check(CircleRules.open(snapshot, center), CommandError.Conflict(ConflictReason.MaintenanceRequired))

  private[social] def sight(connection: Connection, account: AccountId)(using
      world: WorldRuntime): EitherT[IO, CommandError, Option[WorldSight]] =
    EitherT(GetWorldSightMessage(account, Set(account)).plan(connection).map {
      case Left(CommandError.Conflict(ConflictReason.NotInWorld)) => Right(None)
      case Left(other) => Left(other)
      case Right(view) => Right(Some(view))
    })
