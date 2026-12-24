package services.profile.objects

/** 本次发布的款式，按菜单顺序排列。 */
final case class SkinCatalog private (entries: List[Skin])

object SkinCatalog:
  private[profile] def checked(entries: List[Skin]): Either[String, SkinCatalog] =
    val ids = entries.map(_.id)
    for
      _ <- Either.cond(ids.distinct == ids, (), "Duplicate SkinId")
      _ <- Either.cond(ids.contains(SkinId.default), (), "Missing default skin")
    yield SkinCatalog(entries)
