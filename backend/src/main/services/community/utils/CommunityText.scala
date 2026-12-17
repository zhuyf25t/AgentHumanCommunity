package services.community.utils

import services.community.objects.ReportRequest
import services.system.objects.CommandError

private[community] object CommunityText:
  private[community] def cleanReason(raw: String): Either[CommandError, String] =
    ReportRequest.parseReason(raw).left.map(e => CommandError.Invalid("reason", e))
