package services.community.objects

import doobie.Meta
import java.util.UUID
import scala.util.Try

final case class ReportId private (value: UUID):
  require(value != null, "Invalid ReportId")
  override def toString: String = value.toString

object ReportId:
  private[community] def fromGenerated(raw: UUID): ReportId = ReportId(raw)

  def parse(raw: String): Either[String, ReportId] =
    val canonical =
      if raw.matches("[0-9a-f]{32}") then
        s"${raw.take(8)}-${raw.slice(8,12)}-${raw.slice(12,16)}-" +
          s"${raw.slice(16,20)}-${raw.drop(20)}"
      else raw
    Try(UUID.fromString(canonical)).toOption
      .filter(_.toString.equalsIgnoreCase(canonical))
      .map(ReportId(_)).toRight("Invalid ReportId")

  private[services] def compact(id: ReportId): String =
    id.value.toString.replace("-", "")

  private[services] given Meta[ReportId] =
    doobie.postgres.implicits.UuidType
      .timap[ReportId](ReportId(_))(_.value)
