package services.realtime.objects

import services.agent.objects.{AskId, OwnerAsk}
import services.identity.objects.{AccountId}

enum BusItem:
  case Domain(
    audience: Set[AccountId],
    event: Event.World | Event.Social | Event.Chat
  )
  case AskPosted(owner: AccountId, ask: OwnerAsk)
  case AskClosed(owner: AccountId, id: AskId)
  case SelfChanged(account: AccountId)
