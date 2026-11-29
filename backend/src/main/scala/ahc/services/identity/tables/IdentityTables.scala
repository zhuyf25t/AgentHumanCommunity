package ahc.services.identity.tables

import ahc.services.identity.objects.Account
import ahc.services.identity.objects.IdentityTypes.*
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*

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
