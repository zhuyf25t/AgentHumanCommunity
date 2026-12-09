package ahc.services.identity.tables

import ahc.services.identity.objects.Account
import ahc.services.identity.objects.IdentityTypes.*
import ahc.shared.SharedTypes.Timestamp
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*

import java.time.OffsetDateTime
import java.util.UUID

private[identity] object IdentityTables:
  private given Get[AccountId] = Get[UUID].map(AccountId.apply)
  private given Get[Email] = Get[String].temap(Email.parse)
  private given Get[Handle] = Get[String].temap(Handle.parse)
  private given Read[Account] = Read[(AccountId, Email, Handle)].map(Account.apply.tupled)

  def register(account: Account, passwordHash: String, tokenHash: Array[Byte]): ConnectionIO[Either[String, Unit]] =
    val email = account.email.value
    val handle = account.handle.value
    sql"""INSERT INTO accounts (id, email, handle, password_hash, created_at)
          VALUES (${account.id.value}, ${email}::public.citext, $handle, $passwordHash, now())
          ON CONFLICT DO NOTHING""".update.run.flatMap {
      case 1 => addSession(account.id, tokenHash).map(Right(_))
      case _ =>
        // A fresh READ COMMITTED statement sees a competing registration after INSERT waited for it.
        sql"""SELECT CASE WHEN email = ${email}::public.citext THEN 'email' ELSE 'handle' END
              FROM accounts WHERE email = ${email}::public.citext OR handle = $handle
              ORDER BY (email = ${email}::public.citext) DESC LIMIT 1""".query[String].unique.map(Left(_))
    }

  def loginAccount(email: Email): ConnectionIO[Option[(Account, String)]] =
    sql"""SELECT id, email::text, handle, password_hash
          FROM accounts WHERE email = ${email.value}::public.citext""".query[(Account, String)].option

  /** 删掉过期的登录会话与配对码（M6）：查询本来就带 `expires_at > now()`，删除只是不让表无限长。 */
  def pruneExpired: ConnectionIO[Int] =
    for
      sessions <- sql"DELETE FROM human_sessions WHERE expires_at <= now()".update.run
      codes <- sql"DELETE FROM pairing_codes WHERE expires_at <= now()".update.run
    yield sessions + codes

  def addSession(id: AccountId, tokenHash: Array[Byte]): ConnectionIO[Unit] =
    sql"""INSERT INTO human_sessions (token_hash, account_id, expires_at)
          VALUES ($tokenHash, ${id.value}, now() + interval '720 hours')""".update.run.void

  def deleteSession(tokenHash: Array[Byte]): ConnectionIO[Unit] =
    sql"DELETE FROM human_sessions WHERE token_hash = $tokenHash".update.run.void

  def sessionAccount(tokenHash: Array[Byte]): ConnectionIO[Option[Account]] =
    sql"""SELECT a.id, a.email::text, a.handle
          FROM accounts a JOIN human_sessions s ON a.id = s.account_id
          WHERE s.token_hash = $tokenHash AND s.expires_at > now()""".query[Account].option

  def agentAccount(tokenHash: Array[Byte]): ConnectionIO[Option[Account]] =
    sql"""SELECT a.id, a.email::text, a.handle
          FROM accounts a JOIN agent_links l ON a.id = l.account_id
          WHERE l.token_hash = $tokenHash""".query[Account].option

  private given Get[Timestamp] = Get[OffsetDateTime].map(at => Timestamp.fromInstant(at.toInstant))

  private def lockAccount(id: AccountId): ConnectionIO[Unit] =
    sql"SELECT id FROM accounts WHERE id = ${id.value} FOR NO KEY UPDATE".query[UUID].unique.void

  def replacePairingCode(id: AccountId, codeHash: Array[Byte]): ConnectionIO[Timestamp] =
    lockAccount(id) *>
      // 保留碰巧等于候选哈希的旧码，让主键触发回滚重试，避免再次签出同一个码。
      sql"DELETE FROM pairing_codes WHERE account_id = ${id.value} AND code_hash <> $codeHash".update.run *>
      sql"""INSERT INTO pairing_codes (code_hash, account_id, expires_at)
            VALUES ($codeHash, ${id.value}, date_trunc('milliseconds', now() + interval '30 minutes'))
            RETURNING expires_at""".query[Timestamp].unique

  def consumePairingCode(codeHash: Array[Byte]): ConnectionIO[Option[AccountId]] =
    // 与签发、吊销共用账号锁顺序；DELETE 再检查一次，等待期间码可能已被替换或消耗。
    sql"""SELECT id FROM accounts WHERE id = (
            SELECT account_id FROM pairing_codes WHERE code_hash = $codeHash AND expires_at > now()
          ) FOR NO KEY UPDATE""".query[AccountId].option.flatMap {
      case None => Option.empty[AccountId].pure[ConnectionIO]
      case Some(id) =>
        sql"""DELETE FROM pairing_codes
              WHERE code_hash = $codeHash AND account_id = ${id.value} AND expires_at > now()
              RETURNING account_id""".query[AccountId].option
    }

  def rotateAgentToken(id: AccountId, tokenHash: Array[Byte]): ConnectionIO[Boolean] =
    sql"""INSERT INTO agent_links (account_id, token_hash, paired_at)
          VALUES (${id.value}, $tokenHash, date_trunc('milliseconds', statement_timestamp()))
          ON CONFLICT (account_id) DO UPDATE
          SET token_hash = EXCLUDED.token_hash, paired_at = EXCLUDED.paired_at
          WHERE agent_links.token_hash <> EXCLUDED.token_hash""".update.run.map(_ == 1)

  def revokeAgent(id: AccountId): ConnectionIO[Unit] =
    lockAccount(id) *> sql"DELETE FROM agent_links WHERE account_id = ${id.value}".update.run.void

  def pairedAt(id: AccountId): ConnectionIO[Option[Timestamp]] =
    sql"SELECT paired_at FROM agent_links WHERE account_id = ${id.value}".query[Timestamp].option
