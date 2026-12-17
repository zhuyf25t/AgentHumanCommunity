package services.realtime.objects

import services.system.objects.{Timestamp}

final case class AccountTabs(
  tabs: Vector[Tab],
  graceUntil: Option[Timestamp]
)
