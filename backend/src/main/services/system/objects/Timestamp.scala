package services.system.objects

import io.circe.{Decoder, Encoder}
import doobie.Meta
import java.time.Instant
import java.time.format.DateTimeFormatterBuilder
import java.time.temporal.ChronoUnit
import scala.util.Try
import sttp.tapir.Schema

final case class Timestamp private (value: Instant):
  require(value != null && value == value.truncatedTo(ChronoUnit.MILLIS), "Invalid Timestamp")
  override def toString: String = value.toString
  private[services] def toInstant: Instant = value
  def plusMillis(n: Long): Timestamp = Timestamp.fromInstant(value.plusMillis(n))
  def plusSeconds(n: Long): Timestamp = Timestamp.fromInstant(value.plusSeconds(n))
  def iso: String = Timestamp.format.format(value)
  def isBefore(other: Timestamp): Boolean = value.isBefore(other.value)

object Timestamp:
  private val format = new DateTimeFormatterBuilder()
    .appendInstant(3).toFormatter
  def fromInstant(value: Instant): Timestamp =
    Timestamp(value.truncatedTo(ChronoUnit.MILLIS))
  def parse(raw: String): Either[String, Timestamp] =
    Try(Instant.parse(raw)).toEither.left.map(_ => "Invalid timestamp")
      .map(fromInstant)

  given Ordering[Timestamp] = Ordering.fromLessThan((a, b) => a.isBefore(b))

  private[services] given Meta[Timestamp] =
    doobie.postgres.implicits.JavaInstantMeta.timap[Timestamp](fromInstant)(_.value)

  given Encoder[Timestamp] = Encoder.encodeString.contramap(_.iso)
  given Decoder[Timestamp] = Decoder.decodeString.emap(parse)
  given Schema[Timestamp] =
    JsonConventions.named(Schema.schemaForString.format("date-time").as[Timestamp], "system", "Timestamp")
