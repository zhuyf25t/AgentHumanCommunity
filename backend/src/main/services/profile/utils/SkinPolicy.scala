package services.profile.utils

import services.profile.objects.{CardFace, SkinAccess, SkinCatalog, SkinDefinition, SkinId}
import services.system.objects.CommandError

private[profile] object SkinPolicy:
  private[profile] def selectable(
    entry: SkinDefinition, grants: Set[SkinId]
  ): Boolean =
    entry.access match
      case SkinAccess.Public     => true
      case SkinAccess.Restricted => grants.contains(entry.skin.id)
      case SkinAccess.Retired    => false

  private[profile] def validateSkin(
    target: SkinId, catalog: SkinCatalog, grants: Set[SkinId]
  ): Either[CommandError, SkinId] =
    Either.cond(
      catalog.entries.exists(e => e.skin.id == target && selectable(e, grants)),
      target, CommandError.Invalid("skinId", "Skin is unavailable")
    )

  private[profile] def validateForSave(
    current: CardFace, next: CardFace, catalog: SkinCatalog, grants: Set[SkinId]
  ): Either[CommandError, CardFace] =
    CardRules.validate(next).flatMap { card =>
      val entry = catalog.entries.find(_.skin.id == card.skinId)
      if card.skinId == current.skinId && entry.forall(_.access == SkinAccess.Retired)
      then Right(card)
      else validateSkin(card.skinId, catalog, grants).map(_ => card)
    }
