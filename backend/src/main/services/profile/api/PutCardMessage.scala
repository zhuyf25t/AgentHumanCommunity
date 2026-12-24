package services.profile.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{Actor, ActorKind}
import services.identity.tables.AccountTable
import services.profile.objects.{CardFace, FieldChange, PlayerCard}
import services.profile.tables.PlayerCardTable
import services.profile.utils.CardRules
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
      release <- EitherT.liftF(art.pin(connection))
      found <- EitherT.liftF(AccountTable.lock(connection, account))
      _ <- EitherT.cond[IO](found, (), CommandError.NotFound("account"): CommandError)
      current <- EitherT.fromOptionF(PlayerCardTable.cardOf(connection, account),
        CommandError.NotFound("account"): CommandError)
      _ <- EitherT.cond[IO](current.face == change.before, (),
        CommandError.Conflict(ConflictReason.CardChanged): CommandError)
      face <- EitherT.fromEither[IO](CardRules.validate(change.after))
      _ <- EitherT.fromEither[IO](CardRules.validateSkin(face.skinId, release.skins))
      _ <- EitherT.liftF(PlayerCardTable.upsert(connection, account, face))
    yield current.copy(face = face)).value
