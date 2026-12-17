package services.community.objects

import io.circe.syntax.*
import io.circe.{Decoder, DecodingFailure, Encoder, JsonObject}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.SchemaType.{SCoproduct, SchemaWithValue}
import sttp.tapir.{Schema, Validator}

final case class ReportRequest(target: ReportTarget, reason: String)

object ReportRequest:
  private final case class PlayerForm(account: AccountId, reason: String)
  private final case class LineForm(epoch: GlobalEpoch, seq: Long, reason: String)
  private val min = 1
  private val max = 200
  private[community] def parseReason(raw: String): Either[String, String] =
    if !JsonConventions.validText(raw) then Left("Invalid reason")
    else
      val s = raw.trim
      val n = s.codePointCount(0, s.length)
      Either.cond(n >= min && n <= max, s, "Invalid reason")

  private val player = Schema.derived[PlayerForm]
    .modify(_.reason)(s => JsonConventions.textBounds(s, min, max))
  private val line = Schema.derived[LineForm]
    .modify(_.reason)(s => JsonConventions.textBounds(s, min, max))
    .modify(_.seq)(_.validate(Validator.min(1L))
      .validate(Validator.max(JsonConventions.maxSafeInteger)))

  given Encoder.AsObject[ReportRequest] = Encoder.AsObject.instance { r =>
    val reason = parseReason(r.reason)
      .fold(e => throw new IllegalArgumentException(e), identity)
    r.target match
      case ReportTarget.Player(id) =>
        JsonObject("account" -> id.asJson, "reason" -> reason.asJson)
      case ReportTarget.Line(epoch, seq) =>
        require(seq >= 1L && seq <= JsonConventions.maxSafeInteger, "Invalid report sequence")
        JsonObject("epoch" -> epoch.asJson, "seq" -> seq.asJson,
          "reason" -> reason.asJson)
  }
  given Decoder[ReportRequest] = Decoder.instance { c =>
    val keys = c.keys.fold(Set.empty[String])(_.toSet) - "reason"
    val invalid = DecodingFailure("Invalid target", c.history)
    val target: Decoder.Result[ReportTarget] =
      if keys == Set("account") then
        c.get[AccountId]("account").map(ReportTarget.Player(_))
      else if keys == Set("epoch", "seq") then
        for
          e <- c.get[GlobalEpoch]("epoch")
          s <- c.get[Long]("seq")(using JsonConventions.safeLong(1L))
        yield ReportTarget.Line(e, s)
      else Left(invalid)
    for
      t <- target
      reason <- c.get[String]("reason")(using Decoder.decodeString.emap(parseReason))
    yield ReportRequest(t, reason)
  }
  given Schema[ReportRequest] =
    Schema(SCoproduct[ReportRequest](List(player, line), None) { r =>
      r.target match
        case ReportTarget.Player(a) =>
          Some(SchemaWithValue(player, PlayerForm(a, r.reason)))
        case ReportTarget.Line(e, s) =>
          Some(SchemaWithValue(line, LineForm(e, s, r.reason)))
    }).name(Schema.SName("ReportRequest"))
