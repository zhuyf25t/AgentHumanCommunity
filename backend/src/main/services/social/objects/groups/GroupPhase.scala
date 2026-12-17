package services.social.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema, Validator}

enum GroupPhase:
  case Voting(deadline: Timestamp, needed: Int)
  case Active
  case Dissolved

object GroupPhase:
  private[services] def checked(v: GroupPhase): Either[String, GroupPhase] =
    v match
      case Voting(_, n) => Either.cond(n > 0, v, "Invalid voting quorum")
      case Active | Dissolved => Right(v)

  given Encoder[GroupPhase] =
    JsonConventions.checkedEncoder(ConfiguredEncoder.derived[GroupPhase], checked)
  given Decoder[GroupPhase] =
    given Decoder[Int] = JsonConventions.strictInt
    ConfiguredDecoder.derived[GroupPhase].emap(checked)
  private given Schema[Voting] =
    Schema.derived[Voting].modify(_.needed)(_.validate(Validator.min(1)))
  given Schema[GroupPhase] = Schema.derived[GroupPhase]
