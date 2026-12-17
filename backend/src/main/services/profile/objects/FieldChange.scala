package services.profile.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class FieldChange[T](before: T, after: T)

object FieldChange:
  given [T: Encoder]: Encoder[FieldChange[T]] = deriveEncoder
  given [T: Decoder]: Decoder[FieldChange[T]] = JsonConventions.closedRecord(ConfiguredDecoder.derived[FieldChange[T]])
  inline given [T: Schema]: Schema[FieldChange[T]] =
    Schema.derived[FieldChange[T]]
