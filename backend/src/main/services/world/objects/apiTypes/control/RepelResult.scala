package services.world.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

enum RepelResult:
  case InScene(avatar: AvatarView)
  case ReturnedToAtlas(target: AccountId)

object RepelResult:
  private[services] def checked(v: RepelResult): Either[String, RepelResult] =
    v match
      case InScene(avatar) => avatar.controller match
        case Controller.Agent(hp) if hp != Hp.zero => Right(v)
        case _ => Left("Expected an active agent after repel")
      case ReturnedToAtlas(_) => Right(v)

  given Encoder[RepelResult] =
    JsonConventions.checkedEncoder(ConfiguredEncoder.derived[RepelResult], checked)
  given Decoder[RepelResult] = ConfiguredDecoder.derived[RepelResult].emap(checked)
  given Schema[RepelResult] = Schema.derived[RepelResult]
