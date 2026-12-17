package services.system.objects

import services.identity.objects.{AccountId, ActorKind}

private[system] enum RateKey:
  case Account(account: AccountId, via: ActorKind)
  case Ip(address: String)
