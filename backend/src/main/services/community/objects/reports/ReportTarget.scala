package services.community.objects

import services.identity.objects.{AccountId}

enum ReportTarget:
  case Player(account: AccountId)
  case Line(epoch: GlobalEpoch, seq: Long)
