package services.profile.objects

import io.circe.generic.semiauto.{deriveDecoder, deriveEncoder}
import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

final case class SkinCatalog(entries: List[SkinDefinition])

object SkinCatalog:
  given Encoder[SkinCatalog] = deriveEncoder[SkinCatalog]
  given Decoder[SkinCatalog] = deriveDecoder[SkinCatalog]
  given Schema[SkinCatalog] = Schema.derived[SkinCatalog]
