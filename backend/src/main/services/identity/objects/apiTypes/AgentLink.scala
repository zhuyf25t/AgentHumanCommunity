package services.identity.objects

import io.circe.syntax.*
import io.circe.{Decoder, DecodingFailure, Encoder, Json}
import services.system.objects.{Timestamp}
import sttp.tapir.SchemaType.{SCoproduct, SchemaWithValue}
import sttp.tapir.{Schema, Validator}

enum AgentLink:
  case Unpaired
  case Paired(pairedAt: Timestamp)

object AgentLink:
  private final case class Off(paired: Boolean)
  private final case class On(paired: Boolean, pairedAt: Timestamp)
  private val off = Schema.derived[Off].name(Schema.SName("Unpaired"))
    .modify(_.paired)(_.validate(Validator.enumeration(List(false))))
  private val on = Schema.derived[On].name(Schema.SName("Paired"))
    .modify(_.paired)(_.validate(Validator.enumeration(List(true))))

  given Encoder[AgentLink] = Encoder.instance {
    case Unpaired => Json.obj("paired" -> Json.False)
    case Paired(t) =>
      Json.obj("paired" -> Json.True, "pairedAt" -> t.asJson)
  }
  given Decoder[AgentLink] = Decoder.instance { c =>
    val keys = c.keys.fold(Set.empty[String])(_.toSet)
    c.get[Boolean]("paired").flatMap {
      case false if keys == Set("paired") => Right(Unpaired)
      case true if keys == Set("paired", "pairedAt") =>
        c.get[Timestamp]("pairedAt").map(Paired(_))
      case _ => Left(DecodingFailure("Invalid AgentLink", c.history))
    }
  }
  given Schema[AgentLink] =
    Schema(SCoproduct[AgentLink](List(off, on), None) {
      case Unpaired => Some(SchemaWithValue(off, Off(false)))
      case Paired(t) => Some(SchemaWithValue(on, On(true, t)))
    }).name(Schema.SName("AgentLink"))
