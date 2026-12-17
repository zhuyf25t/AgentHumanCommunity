package services.realtime.objects

import java.util.{UUID}

opaque type ConnectionId = UUID

object ConnectionId:
  private[realtime] def fromGenerated(raw: UUID): ConnectionId = raw
