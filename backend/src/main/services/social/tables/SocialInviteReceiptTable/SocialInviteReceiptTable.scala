package services.social.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.implicits.*
import doobie.{Query, Update}
import io.circe.Json
import services.identity.objects.AccountId
import services.social.objects.*
import services.system.api.Connection
import services.system.objects.Timestamp
import services.system.objects.{IdempotencyKey, JsonConventions}

object SocialInviteReceiptTable:
  private val lockKeySql: String =
    """SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(
      'social_invite_receipts/' || ?::uuid::text || '/' || ?::text || '/' || ?::uuid::text, 0
    ))"""
  def lockKey(
    connection: Connection,
    sender: AccountId,
    scope: InviteScope,
    key: IdempotencyKey
  ): IO[Unit] =
    connection.run(
      Query[(AccountId, String, IdempotencyKey), Int](lockKeySql)
        .toQuery0((sender, InviteScope.toString(scope), key)).unique
    ).void

  private val findSql: String =
    """SELECT action, result FROM social_invite_receipts
    WHERE sender_id = ? AND scope = ? AND key = ? AND until_at > ?"""
  def find(
    connection: Connection,
    sender: AccountId,
    scope: InviteScope,
    key: IdempotencyKey,
    now: Timestamp
  ): IO[Option[(String, Json)]] =
    connection.run(
      Query[(AccountId, String, IdempotencyKey, Timestamp), (String, String)](findSql)
        .toQuery0((sender, InviteScope.toString(scope), key, now)).option
    )
      .flatMap(_.traverse { case (action, raw) =>
        IO.fromEither(JsonConventions.decodeStrict[Json](raw)).flatMap { result =>
          IO.raiseWhen(result.isNull)(new IllegalStateException("Empty receipt")).as(action -> result)
        }
      })

  private val rememberSql: String =
    """INSERT INTO social_invite_receipts(sender_id, scope, key, action, result,
      agent_greet_target, agent_greet_at, until_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?::timestamptz + interval '24 hours')
    ON CONFLICT (sender_id, scope, key) DO UPDATE
    SET action = EXCLUDED.action, result = EXCLUDED.result,
        agent_greet_target = EXCLUDED.agent_greet_target,
        agent_greet_at = EXCLUDED.agent_greet_at, until_at = EXCLUDED.until_at
    WHERE social_invite_receipts.until_at <= ?"""
  def remember(
    connection: Connection,
    sender: AccountId,
    scope: InviteScope,
    key: IdempotencyKey,
    action: String,
    result: Json,
    now: Timestamp, newAgentGreet: Option[AccountId] = None
  ): IO[Boolean] =
    val target = newAgentGreet.filter(_ => scope == InviteScope.Acquaint)
    IO.raiseWhen(result.isNull)(new IllegalArgumentException("Empty receipt")) *>
      connection.run(Update[(AccountId, String, IdempotencyKey, String, String,
        Option[AccountId], Option[Timestamp], Timestamp, Timestamp)](rememberSql)
        .run((sender, InviteScope.toString(scope), key, action, result.noSpaces,
          target, target.map(_ => now), now, now))).map(_ == 1)

  private val clearOldSql: String =
    """DELETE FROM social_invite_receipts WHERE until_at <= ?"""
  def clearOld(connection: Connection, now: Timestamp): IO[Int] =
    connection.run(Update[Timestamp](clearOldSql).run(now))

  private val greetedSinceHourSql: String =
    """SELECT agent_greet_target, max(agent_greet_at)
       FROM social_invite_receipts
       WHERE sender_id = ? AND scope = 'acquaint'
         AND agent_greet_target IS NOT NULL
         AND agent_greet_at > ?::timestamptz - interval '60 minutes'
         AND agent_greet_at <= ?
       GROUP BY agent_greet_target"""
  def greetedSinceHour(connection: Connection, sender: AccountId,
    now: Timestamp): IO[Map[AccountId, Timestamp]] =
    connection.run(
      Query[(AccountId, Timestamp, Timestamp), (AccountId, Timestamp)](greetedSinceHourSql)
        .toQuery0((sender, now, now)).to[List]
    ).map(_.toMap)
