package services.profile.objects

import io.circe.generic.semiauto.{deriveDecoder, deriveEncoder}
import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

final case class SkinDefinition(skin: Skin, access: SkinAccess)

object SkinDefinition:
  given Encoder[SkinDefinition] = deriveEncoder[SkinDefinition]
  given Decoder[SkinDefinition] = deriveDecoder[SkinDefinition]
  given Schema[SkinDefinition] = Schema.derived[SkinDefinition]
