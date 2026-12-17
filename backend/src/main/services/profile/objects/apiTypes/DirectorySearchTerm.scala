package services.profile.objects

import doobie.{Meta, Put}
import java.util.Locale
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Codec, Schema}

opaque type DirectorySearchTerm = String

object DirectorySearchTerm:
  private val min = 1
  private val max = 20
  def parse(raw: String): Either[String, DirectorySearchTerm] =
    val s = raw.trim
    val n = s.codePointCount(0, s.length)
    Either.cond(JsonConventions.validText(raw) && n >= min && n <= max, s,
      "Invalid DirectorySearchTerm length")

  given Codec.PlainCodec[DirectorySearchTerm] =
    Codec.string.mapEither(parse)(identity)
      .schema(JsonConventions.textBounds(
        JsonConventions.named(Schema.schemaForString.as[DirectorySearchTerm],
          "profile", "DirectorySearchTerm"), min, max))

  private[profile] given Put[DirectorySearchTerm] =
    Meta.StringMeta.put.contramap[DirectorySearchTerm](_.toLowerCase(Locale.ROOT))
