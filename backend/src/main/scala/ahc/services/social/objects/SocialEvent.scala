package ahc.services.social.objects

import ahc.services.identity.objects.IdentityTypes.*
import ahc.shared.JsonConventions.given
import io.circe.derivation.ConfiguredCodec
import sttp.tapir.Schema

/** social 模块发布到 EventBus 的事件（README §7.8）。 */
enum SocialEvent derives ConfiguredCodec, Schema: // [FROZEN]
  case InvitationSent(invitation: Invitation)
  case InvitationClosed(invitation: Invitation, accepted: Boolean)
  case CircleChanged(circle: Circle)
  case FriendshipChanged(a: AccountId, b: AccountId)
  case GroupChanged(group: Group)
