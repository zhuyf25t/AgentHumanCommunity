package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.chat.objects.{ConversationId, MessageBody}
import services.identity.objects.{Handle}
import services.social.objects.{ChannelName, CircleId}
import services.system.objects.JsonConventions.given
import services.system.objects.{CommandError, IdempotencyKey, JsonConventions}
import services.world.objects.{BodyMode, WorldRevision}
import sttp.tapir.{Schema, Validator}

enum AgentAction:
  case Say(to: AgentTarget[ConversationId], text: MessageBody, key: IdempotencyKey)
  case Greet(to: Handle, key: IdempotencyKey, opening: Option[MessageBody] = None)
  case Answer(to: AgentTarget[AgentTarget.Invited], accept: Boolean)
  case Promote(to: Handle)
  case DrawCircle(name: ChannelName, key: IdempotencyKey)
  case Join(circle: CircleId)
  case Leave(circle: CircleId)
  case Body(mode: BodyMode, expected: WorldRevision)
  case Read(conversation: ConversationId)
  case Ask(question: String, options: List[String])
  case InviteTo(to: Handle, circle: CircleId)
  case Block(to: Handle, reason: String)

object AgentAction:
  given Encoder[AgentAction] =
    JsonConventions.omitAbsentFields(ConfiguredEncoder.derived[AgentAction])
  given Decoder[AgentAction] =
    JsonConventions.rejectNullFields(
      ConfiguredDecoder.derived[AgentAction])
  private val questionMax = 140
  private val optionMax = 20
  private val optionsMin = 2
  private val optionsMax = 4
  private val reasonMax = 60

  private def fits(s: String, max: Int): Boolean =
    if !JsonConventions.validText(s) then false
    else
      val t = s.trim
      t.nonEmpty && t.codePointCount(0, t.length) <= max

  private[agent] def checkAsk(a: Ask): Either[CommandError, Unit] =
    val xs = a.options
    if !fits(a.question, questionMax) then
      Left(CommandError.Invalid("question", "Invalid question"))
    else Either.cond(
      xs.size >= optionsMin && xs.size <= optionsMax &&
        xs.forall(s => fits(s, optionMax)) &&
        xs.map(_.trim).distinct.size == xs.size,
      (), CommandError.Invalid("options", "Invalid options"))

  private[agent] def checkReason(reason: String): Either[CommandError, String] =
    Either.cond(fits(reason, reasonMax), reason.trim,
      CommandError.Invalid("reason", "Invalid reason"))

  private[agent] def questionSchema: Schema[String] =
    JsonConventions.textBounds(Schema.schemaForString, 1, questionMax)

  private[agent] def optionsSchema: Schema[List[String]] =
    val item = JsonConventions.textBounds(Schema.schemaForString, 1, optionMax)
    Schema.schemaForIterable[String, List](using item)
      .copy(isOptional = false)
      .validate(Validator.minSize(optionsMin))
      .validate(Validator.maxSize(optionsMax))

  private given Schema[Ask] =
    Schema.derived[Ask]
      .modify(_.question)(_ => questionSchema)
      .modify(_.options)(_ => optionsSchema)

  private given Schema[Block] =
    Schema.derived[Block].modify(_.reason)(
      s => JsonConventions.textBounds(s, 1, reasonMax))

  given Schema[AgentAction] = Schema.derived[AgentAction]
