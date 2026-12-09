package ahc.services.identity.api

import ahc.infrastructure.Auth
import ahc.services.identity.objects.*
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.identity.tables.IdentityTables
import ahc.shared.CommandError
import cats.effect.IO
import cats.syntax.all.*
import doobie.{ConnectionIO, FC, Transactor}
import doobie.implicits.*
import doobie.postgres.implicits.*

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

  /** 邀请码：去掉空格和连字符、转大写。 */
  private[ahc] def normalizeInvite(raw: String): String = raw.filterNot(c => c.isWhitespace || c == '-').toUpperCase

  // M6.3：用掉一次邀请码；注册失败（邮箱或昵称冲突）时在同一事务里退回。
  private def useInvite(code: String): ConnectionIO[Boolean] =
    sql"""UPDATE invite_codes SET used = used + 1
          WHERE code = $code AND used < uses AND (expires_at IS NULL OR expires_at > now())""".update.run.map(_ == 1)
  private def returnInvite(code: String): ConnectionIO[Int] =
    sql"UPDATE invite_codes SET used = used - 1 WHERE code = $code AND used > 0".update.run

  def live(xa: Transactor[IO], inviteRequired: Boolean = false): IdentityApi = new IdentityApi: // [FROZEN]
    def register(request: RegisterRequest): IO[Either[CommandError, (SessionToken, Actor)]] =
      for
        passwordHash <- PasswordHash.create(request.password)
        id           <- IO(UUID.randomUUID())
        token        <- SessionSecret.generate
        account       = Account(AccountId(id), request.email, request.handle)
        create        = IdentityTables.register(account, passwordHash, SessionSecret.digest(token))
        invite        = request.invite.map(normalizeInvite).filter(_.nonEmpty)
        inserted     <- (invite match
          case _ if !inviteRequired => create.map(_.leftMap(CommandError.Conflict.apply))
          case None => FC.pure[Either[CommandError, Unit]](Left(CommandError.Forbidden("invite")))
          case Some(code) => useInvite(code).flatMap {
            case false => FC.pure[Either[CommandError, Unit]](Left(CommandError.Forbidden("invite")))
            case true => create.flatMap {
              case Left(conflict) => returnInvite(code).as(Left(CommandError.Conflict(conflict)))
              case Right(_) => FC.pure(Right(()))
            }
          }).transact(xa)
      yield inserted.map(_ => (token, Actor(account, ActorKind.Human)))

    def login(request: LoginRequest): IO[Either[CommandError, (SessionToken, Actor)]] =
      for
        row     <- IdentityTables.loginAccount(request.email).transact(xa)
        matches <- IO.blocking(PasswordHash.verify(request.password, row.fold(dummyHash)(_._2)))
        banned  <- row.filter(_ => matches).fold(IO.pure(false)) { (account, _) =>
          sql"SELECT EXISTS (SELECT 1 FROM account_bans WHERE account_id = ${account.id.value} AND until > now())"
            .query[Boolean].unique.transact(xa)
        }
        result  <- row match
          case Some(_) if matches && banned => IO.pure(Left(CommandError.Forbidden("banned")))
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
