package services.profile.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.{Actor, ActorKind}
import services.identity.tables.AccountTable
import services.profile.objects.{ChangeSkinRequest, PlayerCard}
import services.profile.tables.{PlayerCardTable, SkinGrantTable}
import services.profile.utils.SkinPolicy
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.system.api.{APIMessage, ArtRuntime, Connection}
import services.system.objects.{CommandError, ConflictReason}

/** 只更换自己当前穿着的皮肤。 */
final case class ChangeSkinMessage(actor: Actor, request: ChangeSkinRequest)
    (using realtime: RealtimeRuntime, art: ArtRuntime)
    extends APIMessage[Either[CommandError, PlayerCard]]:
  override def plan(connection: Connection): IO[Either[CommandError, PlayerCard]] =
    val account = actor.account.id
    (for
      release <- EitherT(art.pinCards(connection))
      _ <- EitherT(requireControl(connection))
      found <- EitherT.liftF(AccountTable.lock(connection, account))
      _ <- EitherT.cond[IO](found, (), CommandError.NotFound("account"): CommandError)
      current <- EitherT.fromOptionF(PlayerCardTable.cardOf(connection, account),
        CommandError.NotFound("account"): CommandError)
      _ <- EitherT.cond[IO](current.face.skinId == request.expected, (),
        CommandError.Conflict(ConflictReason.SkinChanged): CommandError)
      grants <- EitherT.liftF(SkinGrantTable.granted(connection, account))
      target <- EitherT.fromEither[IO](
        SkinPolicy.validateSkin(request.skinId, release.skins, grants))
      _ <- EitherT.liftF(PlayerCardTable.updateSkin(connection, account, target)
        .whenA(target != current.face.skinId))
    yield current.copy(face = current.face.copy(skinId = target))).value

  private def requireControl(connection: Connection): IO[Either[CommandError, Unit]] =
    actor.via match
      case ActorKind.Human => IO.pure(Right(()))
      case ActorKind.Agent =>
        GateMessage(actor.account.id).plan(connection).map(_.flatMap { gate =>
          Either.cond(gate.blockers.isEmpty, (), CommandError.Paused(gate.blockers))
        })
