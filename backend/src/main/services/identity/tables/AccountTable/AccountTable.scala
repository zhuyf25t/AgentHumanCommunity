package services.identity.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import services.identity.objects.{Account, AccountId, Email, Handle}
import services.system.api.Connection
import services.system.objects.Timestamp

object AccountTable:
  private val insertSql: String =
    """INSERT INTO accounts (id, email, handle, password_hash)
       VALUES (?, ?::public.citext, ?, ?)
       ON CONFLICT DO NOTHING"""
  def insert(connection: Connection, account: Account, passwordHash: String): IO[Boolean] =
    connection.run(Update[(AccountId, String, Handle, String)](insertSql)
      .run((account.id, account.email.value, account.handle, passwordHash))).map(_ == 1)

  private val conflictingFieldSql: String =
    """WITH input AS (SELECT ?::public.citext AS mail, ?::text AS name)
       SELECT CASE WHEN a.email = i.mail THEN 'email' ELSE 'handle' END
       FROM accounts a CROSS JOIN input i
       WHERE a.email = i.mail OR a.handle = i.name
       ORDER BY (a.email = i.mail) DESC LIMIT 1"""
  def conflictingField(
      connection: Connection,
      email: Email,
      handle: Handle
  ): IO[Option["email" | "handle"]] =
    connection.run(Query[(String, Handle), String](conflictingFieldSql)
      .toQuery0((email.value, handle)).option)
      .flatMap(_.traverse(raw => IO.fromEither(readField(raw).leftMap(new IllegalStateException(_)))))

  private val loginAccountSql: String =
    """SELECT id, email::text, handle, password_hash
       FROM accounts WHERE email = ?::public.citext"""
  def loginAccount(connection: Connection, email: Email): IO[Option[(Account, String)]] =
    connection.run(Query[String, (AccountId, String, Handle, String)](loginAccountSql)
      .toQuery0(email.value).option)
      .flatMap(_.traverse(row => IO.fromEither(readLogin(row).leftMap(new IllegalStateException(_)))))

  private val idByHandleSql: String = "SELECT id FROM accounts WHERE handle = ?"
  def idByHandle(connection: Connection, handle: Handle): IO[Option[AccountId]] =
    connection.run(Query[Handle, AccountId](idByHandleSql).toQuery0(handle).option)

  private val handleSql: String = "SELECT handle FROM accounts WHERE id = ?"
  def handle(connection: Connection, id: AccountId): IO[Option[Handle]] =
    connection.run(Query[AccountId, Handle](handleSql).toQuery0(id).option)

  private val handlesSql: String = "SELECT id, handle FROM accounts WHERE id = ANY(?::uuid[])"
  def handles(connection: Connection, ids: Set[AccountId]): IO[Map[AccountId, Handle]] =
    if ids.isEmpty then IO.pure(Map.empty)
    else connection.run(Query[List[AccountId], (AccountId, Handle)](handlesSql)
      .toQuery0(ids.toList).to[List]).map(_.toMap)

  private val createdAtSql: String = "SELECT created_at FROM accounts WHERE id = ?"
  def createdAt(connection: Connection, id: AccountId): IO[Option[Timestamp]] =
    connection.run(Query[AccountId, Timestamp](createdAtSql).toQuery0(id).option)

  private val lockSql: String = "SELECT id FROM accounts WHERE id = ? FOR NO KEY UPDATE"
  def lock(connection: Connection, id: AccountId): IO[Boolean] =
    connection.run(Query[AccountId, AccountId](lockSql).toQuery0(id).option).map(_.contains(id))

  private val lockAllSql: String =
    "SELECT id FROM accounts WHERE id = ANY(?::uuid[]) ORDER BY id FOR NO KEY UPDATE"
  def lockAll(connection: Connection, ids: Set[AccountId]): IO[Set[AccountId]] =
    if ids.isEmpty then IO.pure(Set.empty)
    else connection.run(Query[List[AccountId], AccountId](lockAllSql)
      .toQuery0(ids.toList).to[List]).map(_.toSet)

  private def readField(value: String): Either[String, "email" | "handle"] =
    value match
      case "email"  => Right("email")
      case "handle" => Right("handle")
      case _ => Left("Unknown account conflict field")
  private def readLogin(row: (AccountId, String, Handle, String)): Either[String, (Account, String)] =
    val (id, raw, handle, hash) = row
    Email.parse(raw).map(email => (Account(id, email, handle), hash))
