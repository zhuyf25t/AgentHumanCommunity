package ahc.services.identity.api

import ahc.infrastructure.Auth
import ahc.services.identity.objects.*
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.identity.tables.IdentityTables
import ahc.shared.CommandError
import cats.effect.IO
import cats.syntax.all.*
import doobie.{ConnectionIO, Transactor}
import doobie.implicits.*

import java.sql.SQLException
import java.util.UUID

trait IdentityApi: // [FROZEN]
  def register(request: RegisterRequest): IO[Either[CommandError, (SessionToken, Actor)]]
  def login(request: LoginRequest): IO[Either[CommandError, (SessionToken, Actor)]]
  def logout(token: SessionToken): IO[Unit]
  def actorFor(credentials: Auth.Credentials): IO[Either[CommandError, Actor]]
  def issuePairingCode(actor: Actor): IO[PairingCodeIssued]
  def pair(request: PairRequest): IO[Either[CommandError, AgentCredential]]
  def revokeAgent(actor: Actor): IO[Unit]
  def agentLink(actor: Actor): IO[AgentLink]

object IdentityApi:
  // Same scheme, work factor and lengths as a real stored hash. Never associated with an account.
  private val dummyHash = "pbkdf2-sha256$600000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="

  // 唯一键冲突会使整个事务回滚；重新执行时才生成下一个随机值。
  private def retryHashCollision[A](action: IO[A]): IO[A] =
    action.recoverWith {
      case error: SQLException if error.getSQLState == "23505" => retryHashCollision(action)
    }

  /** 定时清理过期会话与配对码，返回删除的行数（Main 每小时调用一次）。 */
  def pruneExpired(xa: Transactor[IO]): IO[Int] = IdentityTables.pruneExpired.transact(xa)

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

    def issuePairingCode(actor: Actor): IO[PairingCodeIssued] =
      retryHashCollision {
        for
          code <- SessionSecret.generatePairingCode
          expires <- IdentityTables.replacePairingCode(actor.account.id, SessionSecret.digest(code)).transact(xa)
        yield PairingCodeIssued(code, expires)
      }

    def pair(request: PairRequest): IO[Either[CommandError, AgentCredential]] =
      retryHashCollision {
        xa.liftF { lift =>
          def rotate(id: AccountId): ConnectionIO[AgentCredential] =
            lift(SessionSecret.generateAgentToken).flatMap { token =>
              IdentityTables.rotateAgentToken(id, SessionSecret.digest(token)).flatMap {
                case true  => AgentCredential(token).pure[ConnectionIO]
                case false => rotate(id) // 随机结果碰巧与本账号当前凭证相同。
              }
            }

          IdentityTables.consumePairingCode(SessionSecret.digest(request.code)).flatMap {
            case Some(id) => rotate(id).map(Right(_))
            case None     => (Left(CommandError.NotFound("pairingCode")): Either[CommandError, AgentCredential]).pure[ConnectionIO]
          }
        }
      }

    def revokeAgent(actor: Actor): IO[Unit] =
      IdentityTables.revokeAgent(actor.account.id).transact(xa)

    def agentLink(actor: Actor): IO[AgentLink] =
      IdentityTables.pairedAt(actor.account.id).transact(xa).map(at => AgentLink(at.isDefined, at))
