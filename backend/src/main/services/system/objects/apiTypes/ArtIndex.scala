package services.system.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

final case class ArtIndex(release: ReleaseId)

object ArtIndex:
  given Encoder[ArtIndex] = deriveEncoder[ArtIndex]
  given Decoder[ArtIndex] = JsonConventions.closedRecord(ConfiguredDecoder.derived[ArtIndex])
  given Schema[ArtIndex] = Schema.derived[ArtIndex]
