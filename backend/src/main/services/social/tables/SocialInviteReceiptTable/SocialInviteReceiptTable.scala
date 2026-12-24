package services.social.tables

import cats.effect.IO
import doobie.implicits.*
import doobie.{Query, Update}
import services.identity.objects.AccountId
import services.social.objects.{Invitation, InvitationSubject}
import services.system.api.Connection
import services.system.objects.{IdempotencyKey, Timestamp}

/** 每次搭话只保存原目标和返回的截止时间，重试时据此还原原答复。 */
object SocialInviteReceiptTable:
  private val findSql =
    """SELECT target_id, expires_at FROM social_invite_receipts
       WHERE sender_id = ? AND key = ? AND until_at > ?"""

  def find(connection: Connection, sender: AccountId, key: IdempotencyKey,
      now: Timestamp): IO[Option[Invitation]] =
    connection.run(
      Query[(AccountId, IdempotencyKey, Timestamp), (AccountId, Option[Timestamp])](findSql)
        .option((sender, key, now))
    ).map(_.map { case (to, expires) => Invitation(sender, to, InvitationSubject.Acquaint, expires) })

  private val rememberSql =
    """INSERT INTO social_invite_receipts(sender_id, key, target_id, expires_at, agent_greet_at, until_at)
       VALUES (?, ?, ?, ?, ?, ?::timestamptz + interval '24 hours')
       ON CONFLICT (sender_id, key) DO UPDATE
       SET target_id = EXCLUDED.target_id, expires_at = EXCLUDED.expires_at,
           agent_greet_at = EXCLUDED.agent_greet_at, until_at = EXCLUDED.until_at
       WHERE social_invite_receipts.until_at <= ?"""

  def remember(connection: Connection, sender: AccountId, key: IdempotencyKey, to: AccountId,
      expiresAt: Option[Timestamp], now: Timestamp, agentGreetAt: Option[Timestamp] = None): IO[Boolean] =
    connection.run(Update[(AccountId, IdempotencyKey, AccountId, Option[Timestamp],
      Option[Timestamp], Timestamp, Timestamp)](rememberSql)
      .run((sender, key, to, expiresAt, agentGreetAt, now, now))).map(_ == 1)

  private val clearOldSql: String =
    """DELETE FROM social_invite_receipts WHERE until_at <= ?"""
  def clearOld(connection: Connection, now: Timestamp): IO[Int] =
    connection.run(Update[Timestamp](clearOldSql).run(now))

  private val greetedSinceHourSql: String =
    """SELECT target_id, max(agent_greet_at)
       FROM social_invite_receipts
       WHERE sender_id = ?
         AND agent_greet_at IS NOT NULL
         AND agent_greet_at > ?::timestamptz - interval '60 minutes'
         AND agent_greet_at <= ?
       GROUP BY target_id"""
  def greetedSinceHour(connection: Connection, sender: AccountId,
    now: Timestamp): IO[Map[AccountId, Timestamp]] =
    connection.run(
      Query[(AccountId, Timestamp, Timestamp), (AccountId, Timestamp)](greetedSinceHourSql)
        .toQuery0((sender, now, now)).to[List]
    ).map(_.toMap)
