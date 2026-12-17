package services.agent.objects

import io.circe.syntax.*
import io.circe.{Decoder, DecodingFailure, Encoder, Json, JsonObject}
import services.chat.objects.{MessageBody, MessageSeq, RiskFlag}
import services.identity.objects.{ActorKind, Handle}
import services.system.objects.JsonConventions.given
import sttp.tapir.Schema
import sttp.tapir.SchemaType.{SCoproduct, SchemaWithValue}

final case class Line(
  seq: MessageSeq,
  author: Option[(Handle, ActorKind)],
  text: MessageBody,
  flags: List[RiskFlag]
):
  require(seq != MessageSeq.zero, "Posted messages start at 1")
  def from: Option[Handle] = author.map(_._1)
  def via: Option[ActorKind] = author.map(_._2)

object Line:
  private[agent] val historyLimit = 20

  private[agent] def strictlyIncreasing(xs: List[Line]): Boolean =
    xs.iterator.zip(xs.iterator.drop(1)).forall { case (a, b) =>
      summon[Ordering[MessageSeq]].lt(a.seq, b.seq)
    }

  given Encoder[Line] = Encoder.instance { line =>
    val base = JsonObject("seq" -> line.seq.asJson, "text" -> line.text.asJson,
      "flags" -> line.flags.asJson)
    Json.fromJsonObject(line.author.fold(base) { case (who, source) =>
      base.add("from", who.asJson).add("via", source.asJson)
    })
  }

  given Decoder[Line] = Decoder.instance { c =>
    val keys = c.keys.fold(Set.empty[String])(_.toSet)
    val common = Set("seq", "text", "flags")
    val author: Decoder.Result[Option[(Handle, ActorKind)]] =
      if keys == common then Right(None)
      else if keys == common ++ Set("from", "via") then
        for
          who <- c.get[Handle]("from")
          via <- c.get[ActorKind]("via")
        yield Some((who, via))
      else Left(DecodingFailure("Invalid line fields", c.history))
    for
      pair <- author
      seq <- c.get[MessageSeq]("seq")(using MessageSeq.postedDecoder)
      text <- c.get[MessageBody]("text")
      flags <- c.get[List[RiskFlag]]("flags")
    yield Line(seq, pair, text, flags)
  }

  private def field[A](key: String, schema: Schema[A], get: Line => Option[A]) =
    sttp.tapir.SchemaType.SProductField[Line, A](
      sttp.tapir.FieldName(key), schema, get)
  private val common = List(
    field("seq", MessageSeq.postedSchema, l => Some(l.seq)),
    field("text", summon[Schema[MessageBody]], l => Some(l.text)),
    field("flags", summon[Schema[List[RiskFlag]]], l => Some(l.flags)))
  private val system = Schema(sttp.tapir.SchemaType.SProduct[Line](common))
  private val player = Schema(sttp.tapir.SchemaType.SProduct[Line](common ++ List(
    field("from", summon[Schema[Handle]], _.from),
    field("via", summon[Schema[ActorKind]], _.via))))
  given Schema[Line] =
    Schema(SCoproduct[Line](List(system, player), None) { line =>
      Some(SchemaWithValue(if line.author.isDefined then player else system, line))
    }).name(Schema.SName("Line"))
