package services.social.objects

import services.identity.objects.{AccountId}

final case class SocialWork(
  circles: List[CircleId],
  groups: List[GroupId],
  recipients: List[AccountId]
)
