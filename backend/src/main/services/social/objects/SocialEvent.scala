package services.social.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

enum SocialEvent:
  case InvitationSent(invitation: Invitation)
  case InvitationClosed(invitation: Invitation, accepted: Boolean)
  case FriendshipChanged(a: AccountId, b: AccountId)
  case CircleChanged(circle: Circle)
  case GroupChanged(group: Group)

object SocialEvent:
  given Encoder[SocialEvent] = ConfiguredEncoder.derived[SocialEvent]
  given Decoder[SocialEvent] = ConfiguredDecoder.derived[SocialEvent]
  given Schema[SocialEvent] = Schema.derived[SocialEvent]
