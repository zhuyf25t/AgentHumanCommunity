package services.profile.objects

import doobie.{Meta, Put}
import doobie.postgres.implicits.*
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class InterestTag private (value: String):
  require(InterestTag.canonical(value), "Invalid InterestTag")
  override def toString: String = value

object InterestTag:
  private val min = 1
  private val max = 12
  private val maxTags = 8

  private def canonical(s: String): Boolean =
    JsonConventions.trimmedText(s, min, max)

  def parse(raw: String): Either[String, InterestTag] =
    val s = raw.trim
    Either.cond(JsonConventions.validText(raw) && canonical(s), InterestTag(s),
      "Invalid InterestTag length")

  given Encoder[InterestTag] = Encoder.encodeString.contramap(_.value)
  given Decoder[InterestTag] = Decoder.decodeString.emap(parse)
  given tagSchema: Schema[InterestTag] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[InterestTag], "profile", "InterestTag"),
      min, max)

  private[services] def validList(tags: List[InterestTag]): Boolean =
    tags.sizeIs <= maxTags && tags.distinct.size == tags.size

  private[services] def listSchema: Schema[List[InterestTag]] =
    JsonConventions.requiredList[InterestTag](using tagSchema)
      .validate(Validator.maxSize(maxTags))

  private[profile] given Meta[InterestTag] =
    Meta.StringMeta.tiemap[InterestTag](parse)(_.value)
  private[profile] given Put[List[InterestTag]] =
    Put[Array[String]].contramap(tags => tags.iterator.map(_.value).toArray)
