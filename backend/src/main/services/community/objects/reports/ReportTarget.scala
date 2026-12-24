package services.community.objects

import services.identity.objects.{AccountId}

enum ReportTarget:
  case Player(account: AccountId)
  case Line(lineId: GlobalLineId)
