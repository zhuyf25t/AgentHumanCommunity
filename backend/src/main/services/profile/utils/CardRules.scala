package services.profile.utils

import services.identity.objects.Handle
import services.profile.objects.{CardBio, CardFace, CardPatch, DisplayName, FieldChange, InterestTag, SkinCatalog, SkinId}
import services.system.objects.{CommandError, ConflictReason}

private[profile] object CardRules:
  private[profile] def defaultFace(handle: Handle): CardFace =
    // Handle 仅包含 ASCII 字符，截断不会拆开代理对。
    val face = for
      name <- DisplayName.parse(handle.toString.take(16))
      bio <- CardBio.parse("")
    yield CardFace(name, SkinId.default, bio, Nil)
    face.fold(reason => throw new IllegalStateException(reason), identity)

  private[profile] def validate(face: CardFace): Either[CommandError, CardFace] =
    Either.cond(InterestTag.validList(face.tags), face,
      CommandError.Invalid("tags", "Too many or duplicate tags"))

  private[profile] def validateSkin(id: SkinId, catalog: SkinCatalog): Either[CommandError, Unit] =
    Either.cond(catalog.entries.exists(_.id == id), (),
      CommandError.Invalid("skinId", "Skin is unavailable"))

  private[profile] def merge(
    current: CardFace, patch: CardPatch
  ): Either[CommandError, CardFace] =
    def change[A](value: A, edit: Option[FieldChange[A]]): Either[CommandError, A] =
      edit match
        case None => Right(value)
        case Some(edit) if edit.before != value =>
          Left(CommandError.Conflict(ConflictReason.CardChanged))
        case Some(edit) => Right(edit.after)

    for
      _ <- Either.cond(CardPatch.valid(patch), (),
        CommandError.Invalid("patch", "Invalid card patch"))
      displayName <- change(current.displayName, patch.displayName)
      bio <- change(current.bio, patch.bio)
      tags <- change(current.tags, patch.tags)
      about <- change(current.about, patch.about)
    yield current.copy(displayName = displayName, bio = bio, tags = tags, about = about)
