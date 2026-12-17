package services.community.objects

import services.identity.objects.{AccountId, Handle}
import services.system.objects.{Timestamp}

final case class Report(
  id: ReportId,
  reporter: Option[AccountId],
  target: AccountId,
  handle: Handle,
  excerpt: Option[GlobalText],
  reason: String,
  createdAt: Timestamp,
  handledAt: Option[Timestamp]
)
