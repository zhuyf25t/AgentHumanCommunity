package services.profile.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema, Validator}

enum SkinAccess:
  case Public, Restricted, Retired

object SkinAccess:
  def toString(value: SkinAccess): String = value match
    case SkinAccess.Public     => "public"
    case SkinAccess.Restricted => "restricted"
    case SkinAccess.Retired    => "retired"

  def fromString(raw: String): Either[String, SkinAccess] =
    values.find(v => toString(v) == raw).toRight("Invalid SkinAccess")

  given Encoder[SkinAccess] = Encoder.encodeString.contramap(toString)
  given Decoder[SkinAccess] = Decoder.decodeString.emap(fromString)
  given Schema[SkinAccess] =
    Schema.schemaForString.map[SkinAccess](s => fromString(s).toOption)(toString)
      .validate(Validator.enumeration(values.toList, v => Some(toString(v))))
