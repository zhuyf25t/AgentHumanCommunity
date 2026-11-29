package ahc.services.identity.api

import ahc.infrastructure.Auth
import ahc.services.identity.objects.*
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.identity.tables.IdentityTables
import ahc.shared.CommandError
import cats.effect.IO
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*

import java.util.UUID

trait IdentityApi: // [FROZEN]
  def register(request: RegisterRequest): IO[Either[CommandError, (SessionToken, Actor)]]
  def login(request: LoginRequest): IO[Either[CommandError, (SessionToken, Actor)]]
  def logout(token: SessionToken): IO[Unit]
  def actorFor(credentials: Auth.Credentials): IO[Either[CommandError, Actor]]

object IdentityApi:
  // Same scheme, work factor and lengths as a real stored hash. Never associated with an account.
  private val dummyHash = "pbkdf2-sha256$600000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="

  def live(xa: Transactor[IO]): IdentityApi = new IdentityApi: // [FROZEN]
    def register(request: RegisterRequest): IO[Either[CommandError, (SessionToken, Actor)]] =
      for
        passwordHash <- PasswordHash.create(request.password)
        id           <- IO(UUID.randomUUID())
        token        <- SessionSecret.generate
        account       = Account(AccountId(id), request.email, request.handle)
        inserted     <- IdentityTables.register(account, passwordHash, SessionSecret.digest(token)).transact(xa)
      yield inserted.bimap(CommandError.Conflict.apply, _ => (token, Actor(account, ActorKind.Human)))

    def login(request: LoginRequest): IO[Either[CommandError, (SessionToken, Actor)]] =
      for
        row     <- IdentityTables.loginAccount(request.email).transact(xa)
        matches <- IO.blocking(PasswordHash.verify(request.password, row.fold(dummyHash)(_._2)))
        result  <- row match
          case Some((account, _)) if matches =>
            SessionSecret.generate.flatMap { token =>
              IdentityTables.addSession(account.id, SessionSecret.digest(token)).transact(xa)
                .as(Right((token, Actor(account, ActorKind.Human))))
            }
          case _ => IO.pure(Left(CommandError.Unauthenticated))
      yield result

    def logout(token: SessionToken): IO[Unit] =
      IdentityTables.deleteSession(SessionSecret.digest(token)).transact(xa)

    def actorFor(credentials: Auth.Credentials): IO[Either[CommandError, Actor]] = credentials match
      case (Some(_), Some(_)) =>
        IO.pure(Left(CommandError.Invalid("credentials", "会话 Cookie 与 Bearer 凭证只能使用一种")))
      case (None, None) => IO.pure(Left(CommandError.Unauthenticated))
      case (Some(token), None) =>
        IdentityTables.sessionAccount(SessionSecret.digest(token)).transact(xa)
          .map(_.map(Actor(_, ActorKind.Human)).toRight(CommandError.Unauthenticated))
      case (None, Some(token)) =>
        IdentityTables.agentAccount(SessionSecret.digest(token)).transact(xa)
          .map(_.map(Actor(_, ActorKind.Agent)).toRight(CommandError.Unauthenticated))
