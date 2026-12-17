package services.identity.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import doobie.postgres.implicits.JavaOffsetDateTimeMeta
import java.time.OffsetDateTime
import services.identity.objects.{InviteCode, InviteCodeRecord}
import services.system.api.Connection
import services.system.objects.Timestamp

object InviteCodeTable:
  private val createSql: String =
    """INSERT INTO invite_codes (code, uses, expires_at, note)
       VALUES (?, ?, statement_timestamp() + make_interval(days => ?::integer), ?)
       ON CONFLICT (code) DO NOTHING"""
  def create(
      connection: Connection,
      code: InviteCode,
      uses: Int,
      days: Int,
      note: String
  ): IO[Boolean] =
    connection.run(Update[(String, Int, Int, String)](createSql)
      .run((code.value, uses, days, note))).map(_ == 1)

  private val listSql: String =
    """SELECT code, used, uses, expires_at, note
       FROM invite_codes ORDER BY created_at DESC, code"""
  def list(connection: Connection): IO[List[InviteCodeRecord]] =
    connection.run(Query[Unit, (String, Int, Int, Option[OffsetDateTime], String)](listSql)
      .toQuery0(()).to[List])
      .flatMap(_.traverse(row => IO.fromEither(readRecord(row).leftMap(new IllegalStateException(_)))))

  private val stopSql: String =
    """UPDATE invite_codes
       SET expires_at = LEAST(expires_at, date_trunc('milliseconds', statement_timestamp()))
       WHERE code = ?"""
  def stop(connection: Connection, code: InviteCode): IO[Boolean] =
    connection.run(Update[String](stopSql).run(code.value)).map(_ == 1)

  private val useSql: String =
    """UPDATE invite_codes SET used = used + 1
       WHERE code = ? AND used < uses
         AND (expires_at IS NULL OR expires_at > clock_timestamp())"""
  def use(connection: Connection, code: InviteCode): IO[Boolean] =
    connection.run(Update[String](useSql).run(code.value)).map(_ == 1)

  private def readRecord(
      row: (String, Int, Int, Option[OffsetDateTime], String)
  ): Either[String, InviteCodeRecord] =
    val (raw, used, uses, expires, note) = row
    InviteCode.parse(raw).map { code =>
      InviteCodeRecord(code, used, uses, expires.map(t => Timestamp.fromInstant(t.toInstant)), note)
    }
