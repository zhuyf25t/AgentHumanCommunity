package services.profile.api

import cats.effect.IO
import services.profile.objects.{CardFace, CardPatch}
import services.profile.utils.CardRules
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** 按最新名片试合并一份建议。 */
final case class ValidateCardMessage(current: CardFace, patch: CardPatch)
    extends APIMessage[Either[CommandError, CardFace]]:
  override def plan(connection: Connection): IO[Either[CommandError, CardFace]] =
    IO.pure(CardRules.merge(current, patch)
      .flatMap(CardRules.validate))
