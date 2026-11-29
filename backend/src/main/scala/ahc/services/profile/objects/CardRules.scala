package ahc.services.profile.objects

import ahc.services.identity.objects.IdentityTypes.Handle
import ahc.services.profile.objects.ProfileTypes.{CardBio, DisplayName}
import ahc.shared.CommandError

object CardRules: // [FROZEN]
  val pageSize: Int = 20

  def defaultFace(handle: Handle): CardFace =
    // Handle guarantees 3–20 ASCII characters, so the prefix is a valid display name.
    val name = DisplayName.parse(handle.value.take(16)).toOption.get
    CardFace(name, Sprite.Scholar, CardBio.parse("").toOption.get, Nil)

  def validate(face: CardFace): Either[CommandError, CardFace] =
    if face.tags.size > CardFace.maxTags then
      Left(CommandError.Invalid("tags", s"最多可以设置 ${CardFace.maxTags} 个标签"))
    else if face.tags.distinct != face.tags then
      Left(CommandError.Invalid("tags", "标签不能重复"))
    else Right(face)
