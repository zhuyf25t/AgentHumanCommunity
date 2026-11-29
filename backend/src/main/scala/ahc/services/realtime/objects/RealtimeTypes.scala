package ahc.services.realtime.objects

import java.util.UUID

object RealtimeTypes: // [FROZEN]
  opaque type ConnectionId = UUID
  object ConnectionId:
    def apply(value: UUID): ConnectionId = value
    extension (id: ConnectionId) def value: UUID = id
