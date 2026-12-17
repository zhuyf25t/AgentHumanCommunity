package services.identity.api

import cats.effect.IO
import services.identity.objects.{Account, Actor, ActorKind, AgentToken, SessionToken}
import services.identity.tables.{AccountBanTable, AgentLinkTable, HumanSessionTable}
import services.identity.utils.CredentialSecrets
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}

/** Resolve exactly one credential. A websocket receives callbacks bound to that login. */
final case class ResolveActorMessage(
  session: Option[SessionToken], bearer: Option[AgentToken],
  onSocket: Option[(
    SessionToken => Boolean,
    Connection => IO[Option[Timestamp]]
  ) => IO[Unit]] = None
) extends APIMessage[Either[CommandError, Actor]]:
  override def plan(connection: Connection): IO[Either[CommandError, Actor]] =
    (session, bearer) match
      case (Some(_), Some(_)) =>
        IO.pure(Left(CommandError.Invalid("credentials", "Use one credential")))
      case (None, None) => IO.pure(Left(CommandError.Unauthenticated))
      case (Some(token), None) =>
        HumanSessionTable.sessionAccount(connection, token)
          .flatMap(check(connection, _, ActorKind.Human))
          .flatTap {
            case Right(actor) =>
              onSocket.fold(IO.unit) { bind =>
                HumanSessionTable.socketExpiry(actor.account.id, token)
                  .flatMap(expiry => bind(CredentialSecrets.sessionMatcher(token), expiry))
              }
            case Left(_) => IO.unit
          }
      case (None, Some(token)) =>
        if onSocket.isDefined then IO.pure(Left(CommandError.Unauthenticated))
        else AgentLinkTable.agentAccount(connection, token)
          .flatMap(check(connection, _, ActorKind.Agent))

  private def check(
    connection: Connection, account: Option[Account], via: ActorKind
  ): IO[Either[CommandError, Actor]] =
    account match
      case None => IO.pure(Left(CommandError.Unauthenticated))
      case Some(owner) =>
        AccountBanTable.isBanned(connection, owner.id)
          .map(banned => Either.cond(!banned, Actor(owner, via), CommandError.Unauthenticated))

  override def toString: String = "ResolveActorMessage([已隐藏])"
