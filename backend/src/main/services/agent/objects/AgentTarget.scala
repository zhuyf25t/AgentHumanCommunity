package services.agent.objects

import io.circe.syntax.*
import io.circe.{Decoder, DecodingFailure, Encoder, Json}
import services.chat.objects.{ConversationId}
import services.identity.objects.{Handle}
import services.social.objects.{CircleId, GroupId, InvitationSubject}
import sttp.tapir.{Schema, Validator}
import sttp.tapir.SchemaType.{SCoproduct, SchemaWithValue, SProduct, SProductField}

enum AgentTarget[A <: ConversationId | InvitationSubject.ToCircle | InvitationSubject.ToGroup]:
  case Person(handle: Handle)
  case Id(value: A)

object AgentTarget:
  type Invited = InvitationSubject.ToCircle | InvitationSubject.ToGroup

  private def mention(h: Handle): String = "@" + h.toString
  private val person = Schema.schemaForString
    .validate(Validator.pattern("^@" + Handle.pattern.stripPrefix("^")))

  given roomEncoder: Encoder[AgentTarget[ConversationId]] = Encoder.instance {
    case Person(h) => Json.fromString(mention(h))
    case Id(id)    => id.asJson
  }
  given roomDecoder: Decoder[AgentTarget[ConversationId]] = Decoder.instance { c =>
    c.value.asString match
      case Some(s) if s.startsWith("@") =>
        Handle.parse(s.drop(1)).left.map(e => DecodingFailure(e, c.history))
          .map(h => Person[ConversationId](h))
      case _ => c.as[ConversationId].map(id => Id[ConversationId](id))
  }
  given roomSchema: Schema[AgentTarget[ConversationId]] =
    val room = summon[Schema[ConversationId]]
    Schema(SCoproduct[AgentTarget[ConversationId]](List(person, room), None) {
      case Person(h) => Some(SchemaWithValue(person, mention(h)))
      case Id(id)    => Some(SchemaWithValue(room, id))
    }).name(Schema.SName("RoomTarget"))

  given inviteEncoder: Encoder[AgentTarget[Invited]] = Encoder.instance {
    case Person(h) => Json.fromString(mention(h))
    case Id(v)     => (v: InvitationSubject).asJson
  }
  given inviteDecoder: Decoder[AgentTarget[Invited]] = Decoder.instance { c =>
    c.value.asString match
      case Some(s) if s.startsWith("@") =>
        Handle.parse(s.drop(1)).left.map(e => DecodingFailure(e, c.history))
          .map(h => Person[Invited](h))
      case _ => c.as[InvitationSubject].flatMap {
        case v: InvitationSubject.ToCircle => Right(Id[Invited](v))
        case v: InvitationSubject.ToGroup  => Right(Id[Invited](v))
        case _ => Left(DecodingFailure("Invalid invitation target", c.history))
      }
  }
  private def branch[A, B](tag: String, field: String, read: A => B)(using s: Schema[B]): Schema[A] =

    val kind = Schema.schemaForString.validate(Validator.enumeration(List(tag)))
    Schema(SProduct[A](List(
      SProductField[A, String](sttp.tapir.FieldName("kind"), kind, _ => Some(tag)),
      SProductField[A, B](sttp.tapir.FieldName(field), s, a => Some(read(a))))))
  given inviteSchema: Schema[AgentTarget[Invited]] =
    val circle = branch[InvitationSubject.ToCircle, CircleId]("ToCircle", "circle", _.circle)
    val group = branch[InvitationSubject.ToGroup, GroupId]("ToGroup", "group", _.group)
    Schema(SCoproduct[AgentTarget[Invited]](List(person, circle, group), None) {
      case Person(h) => Some(SchemaWithValue(person, mention(h)))
      case Id(v: InvitationSubject.ToCircle) => Some(SchemaWithValue(circle, v))
      case Id(v: InvitationSubject.ToGroup)  => Some(SchemaWithValue(group, v))
    }).name(Schema.SName("InviteTarget"))
