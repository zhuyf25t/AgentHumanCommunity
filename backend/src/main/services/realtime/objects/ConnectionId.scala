package services.realtime.objects

import java.util.UUID

final case class ConnectionId private (value: UUID):
  require(value != null, "Invalid ConnectionId")
  override def toString: String = value.toString

object ConnectionId:
  private[realtime] def fromGenerated(raw: UUID): ConnectionId = ConnectionId(raw)
