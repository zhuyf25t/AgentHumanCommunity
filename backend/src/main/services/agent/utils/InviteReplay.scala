package services.agent.utils

import cats.effect.IO
import io.circe.{DecodingFailure, Error, Json}
import io.circe.syntax.*
import services.agent.objects.{AgentAction, AgentView}
import services.identity.objects.AccountId
import services.social.objects.InviteScope
import services.social.tables.SocialInviteReceiptTable
import services.system.api.Connection
import services.system.objects.{CommandError, ConflictReason, IdempotencyKey, Timestamp}

private[agent] object InviteReplay:
  private[agent] def fingerprint(action: AgentAction.InviteTo): String =
    (action: AgentAction).asJson.noSpaces

  private[agent] def encode(result: Either[CommandError, Unit]): Json = result match
    case Right(()) => Json.obj("kind" -> "Succeeded".asJson)
    case Left(error) => Json.obj("kind" -> "Rejected".asJson, "error" -> error.asJson)

  private[agent] def decode(raw: Json): Either[Error, Either[CommandError, Unit]] =
    val c = raw.hcursor
    val fields = c.keys.fold(Set.empty[String])(_.toSet)
    c.get[String]("kind").toOption match
      case Some("Succeeded") if fields == Set("kind") => Right(Right(()))
      case Some("Rejected") if fields == Set("kind", "error") => c.get[CommandError]("error").map(Left(_))
      case Some("Succeeded") | Some("Rejected") =>
        Left(DecodingFailure("Invalid AgentAct result", c.history))
      // 旧版曾直接存整份视图或业务错误。仅确认操作结果，绝不回放正文。
      case _ => raw.as[CommandError].map(e => Left(e): Either[CommandError, Unit])
        .orElse(raw.as[AgentView].map(_ => Right(())))

  private[agent] def read(
    connection: Connection, account: AccountId, action: AgentAction.InviteTo,
    key: IdempotencyKey, at: Timestamp
  ): IO[Option[Either[CommandError, Unit]]] =
    val scope = InviteScope.AgentAct
    SocialInviteReceiptTable.lockKey(connection, account, scope, key) *>
      SocialInviteReceiptTable.find(connection, account, scope, key, at).flatMap {
        case None => IO.pure(None)
        case Some((stored, _)) if stored != fingerprint(action) =>
          IO.pure(Some(Left(CommandError.Conflict(ConflictReason.IdempotencyKey))))
        case Some((_, raw)) => IO.fromEither(decode(raw)).map(Some(_))
      }

  private[agent] def save(
    connection: Connection, account: AccountId, action: AgentAction.InviteTo,
    key: IdempotencyKey, result: Either[CommandError, Unit], at: Timestamp
  ): IO[Boolean] =
    SocialInviteReceiptTable.remember(connection, account, InviteScope.AgentAct,
      key, fingerprint(action), encode(result), at)
