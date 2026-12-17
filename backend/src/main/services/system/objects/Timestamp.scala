package services.system.objects

import io.circe.{Decoder, Encoder}
import doobie.Meta
import java.time.Instant
import java.time.format.DateTimeFormatterBuilder
import java.time.temporal.ChronoUnit
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

opaque type Timestamp = Instant

object Timestamp:
  private val format = new DateTimeFormatterBuilder()
    .appendInstant(3).toFormatter
  def fromInstant(value: Instant): Timestamp =
    value.truncatedTo(ChronoUnit.MILLIS)
  def parse(raw: String): Either[String, Timestamp] =
    Try(Instant.parse(raw)).toEither.left.map(_ => "Invalid timestamp")
      .map(fromInstant)
  extension (t: Timestamp)
    private[services] def toInstant: Instant = t
    def plusMillis(n: Long): Timestamp = fromInstant(t.plusMillis(n))
    def iso: String = format.format(t)
    def plusSeconds(n: Long): Timestamp = fromInstant(t.plusSeconds(n))
    def isBefore(other: Timestamp): Boolean = t.compareTo(other) < 0
  given Ordering[Timestamp] = Ordering.fromLessThan((a, b) => a.isBefore(b))

  private[services] given Meta[Timestamp] =
    doobie.postgres.implicits.JavaInstantMeta.timap[Timestamp](fromInstant)(t => t)

  given Encoder[Timestamp] = Encoder.encodeString.contramap(_.iso)
  given Decoder[Timestamp] = Decoder.decodeString.emap(parse)
  given Schema[Timestamp] =
    JsonConventions.named(Schema.schemaForString.format("date-time").as[Timestamp], "system", "Timestamp")
