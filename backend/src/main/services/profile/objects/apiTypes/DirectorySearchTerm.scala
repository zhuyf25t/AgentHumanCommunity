package services.profile.objects

import doobie.{Meta, Put}
import java.util.Locale
import services.system.objects.JsonConventions
import sttp.tapir.{Codec, Schema}

final case class DirectorySearchTerm private (value: String):
  require(DirectorySearchTerm.canonical(value), "Invalid DirectorySearchTerm")
  override def toString: String = value

object DirectorySearchTerm:
  private val min = 1
  private val max = 20

  private def canonical(s: String): Boolean =
    JsonConventions.trimmedText(s, min, max)

  def parse(raw: String): Either[String, DirectorySearchTerm] =
    val s = raw.trim
    Either.cond(JsonConventions.validText(raw) && canonical(s), DirectorySearchTerm(s),
      "Invalid DirectorySearchTerm length")

  given Codec.PlainCodec[DirectorySearchTerm] =
    Codec.string.mapEither(parse)(_.value)
      .schema(JsonConventions.textBounds(
        JsonConventions.named(Schema.schemaForString.as[DirectorySearchTerm],
          "profile", "DirectorySearchTerm"), min, max))

  private[profile] given Put[DirectorySearchTerm] =
    Meta.StringMeta.put.contramap[DirectorySearchTerm](_.value.toLowerCase(Locale.ROOT))
