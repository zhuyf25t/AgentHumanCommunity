package services.profile.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum CampusIdentity:
  case Undergraduate, MastersStudent, DoctoralStudent, Staff, Alumni

object CampusIdentity:
  def toString(value: CampusIdentity): String = value.toString
  def fromString(raw: String): Either[String, CampusIdentity] =
    values.find(v => toString(v) == raw).toRight("Invalid CampusIdentity")

  given Encoder[CampusIdentity] = Encoder.encodeString.contramap(toString)
  given Decoder[CampusIdentity] = Decoder.decodeString.emap(fromString)
  given Schema[CampusIdentity] =
    Schema.derivedEnumeration[CampusIdentity].defaultStringBased
