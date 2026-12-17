package services.social.objects

import services.identity.objects.{AccountId}

private[social] enum CircleGuidance:
  case Approaching(account: AccountId)
  case Joined(account: AccountId)
