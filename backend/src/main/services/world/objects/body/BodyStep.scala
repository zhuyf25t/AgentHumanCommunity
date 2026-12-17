package services.world.objects


enum BodyStep:
  case Continue(body: BodyState, avatar: AvatarState)
  case Finished(avatar: AvatarState, reason: BodyDoneReason)
