package services.profile.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{Actor, ActorKind}
import services.identity.tables.AccountTable
import services.profile.objects.{CardFace, FieldChange, PlayerCard}
import services.profile.tables.{PlayerCardTable, SkinGrantTable}
import services.profile.utils.SkinPolicy
import services.system.api.{APIMessage, ArtRuntime, Connection}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason}

/** 本人保存完整名片，拒绝过期原件。 */
final case class PutCardMessage(actor: Actor, change: FieldChange[CardFace])
    (using art: ArtRuntime)
    extends APIMessage[Either[CommandError, PlayerCard]]:
  override def plan(connection: Connection): IO[Either[CommandError, PlayerCard]] =
    val account = actor.account.id
    (for
      _ <- EitherT.cond[IO](actor.via == ActorKind.Human, (),
        CommandError.Forbidden(ForbiddenReason.HumanOnly): CommandError)
      release <- EitherT(art.pinCards(connection))
      found <- EitherT.liftF(AccountTable.lock(connection, account))
      _ <- EitherT.cond[IO](found, (), CommandError.NotFound("account"): CommandError)
      current <- EitherT.fromOptionF(PlayerCardTable.cardOf(connection, account),
        CommandError.NotFound("account"): CommandError)
      _ <- EitherT.cond[IO](current.face == change.before, (),
        CommandError.Conflict(ConflictReason.CardChanged): CommandError)
      grants <- EitherT.liftF(SkinGrantTable.granted(connection, account))
      face <- EitherT.fromEither[IO](SkinPolicy.validateForSave(
        current.face, change.after, release.skins, grants))
      _ <- EitherT.liftF(PlayerCardTable.upsert(connection, account, face))
    yield current.copy(face = face)).value
