package services.agent.objects

import io.circe.syntax.*
import io.circe.{Decoder, DecodingFailure, Encoder, Json}
import services.chat.objects.{ConversationId}
import services.identity.objects.{Handle}
import sttp.tapir.{Schema, Validator}
import sttp.tapir.SchemaType.{SCoproduct, SchemaWithValue}

/** 消息可以发给好友或会话。 */
enum AgentTarget:
  case Person(handle: Handle)
  case Id(value: ConversationId)

object AgentTarget:

  private def mention(h: Handle): String = "@" + h.toString
  private val person = Schema.schemaForString
    .validate(Validator.pattern("^@" + Handle.pattern.stripPrefix("^")))

  given roomEncoder: Encoder[AgentTarget] = Encoder.instance {
    case Person(h) => Json.fromString(mention(h))
    case Id(id)    => id.asJson
  }
  given roomDecoder: Decoder[AgentTarget] = Decoder.instance { c =>
    c.value.asString match
      case Some(s) if s.startsWith("@") =>
        Handle.parse(s.drop(1)).left.map(e => DecodingFailure(e, c.history))
          .map(h => Person(h))
      case _ => c.as[ConversationId].map(id => Id(id))
  }
  given roomSchema: Schema[AgentTarget] =
    val room = summon[Schema[ConversationId]]
    Schema(SCoproduct[AgentTarget](List(person, room), None) {
      case Person(h) => Some(SchemaWithValue(person, mention(h)))
      case Id(id)    => Some(SchemaWithValue(room, id))
    }).name(Schema.SName("RoomTarget"))
