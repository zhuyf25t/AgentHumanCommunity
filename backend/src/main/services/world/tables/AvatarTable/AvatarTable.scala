package services.world.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import services.identity.objects.{AccountId, ActorKind}
import services.system.api.Connection
import services.system.objects.Timestamp
import services.world.objects.{AvatarRecord, Hp, Mp}

object AvatarTable:
  private type Row = (Double, Timestamp, Int, Timestamp, String, Option[Timestamp])

  private val ensureSql: String =
    """INSERT INTO avatars (account_id, delegation, mp, mp_at, hp, hp_at)
       VALUES (?, 'human', ?, ?, ?, ?)
       ON CONFLICT (account_id) DO NOTHING"""
  def ensure(
    connection: Connection, id: AccountId, now: Timestamp, mp: Mp, hp: Hp
  ): IO[Unit] =
    connection.run(Update[(AccountId, Double, Timestamp, Int, Timestamp)](ensureSql)
      .run((id, mp.toDouble, now, hp.toInt, now))).void

  private val findSql: String =
    """SELECT mp, mp_at, hp, hp_at, delegation, social_cooldown_until
       FROM avatars WHERE account_id = ?"""
  def find(connection: Connection, id: AccountId): IO[Option[AvatarRecord]] =
    connection.run(Query[AccountId, Row](findSql).option(id)).flatMap(_.traverse(readRecord))

  private val loadForUpdateSql: String =
    """SELECT mp, mp_at, hp, hp_at, delegation, social_cooldown_until
       FROM avatars WHERE account_id = ? FOR UPDATE"""
  def loadForUpdate(connection: Connection, id: AccountId): IO[Option[AvatarRecord]] =
    connection.run(Query[AccountId, Row](loadForUpdateSql).option(id)).flatMap(_.traverse(readRecord))

  private val delegationSql: String =
    "SELECT delegation FROM avatars WHERE account_id = ?"
  def delegation(connection: Connection, id: AccountId): IO[ActorKind] =
    connection.run(Query[AccountId, String](delegationSql).option(id)).flatMap {
      case None => IO.pure(ActorKind.Human)
      case Some(value) => checked(readDelegation(value))
    }

  private val cooldownSql: String =
    "SELECT social_cooldown_until FROM avatars WHERE account_id = ?"
  def cooldown(connection: Connection, id: AccountId): IO[Option[Timestamp]] =
    connection.run(Query[AccountId, Option[Timestamp]](cooldownSql).option(id)).map(_.flatten)

  private val setDelegationSql: String =
    "UPDATE avatars SET delegation = ? WHERE account_id = ?"
  def setDelegation(connection: Connection, id: AccountId, delegation: ActorKind): IO[Unit] =
    connection.run(Update[(String, AccountId)](setDelegationSql)
      .run((storedDelegation(delegation), id))).flatMap(requireOne)

  private val saveVitalsSql: String =
    "UPDATE avatars SET mp = ?, mp_at = ?, hp = ?, hp_at = ? WHERE account_id = ?"
  def saveVitals(
    connection: Connection, id: AccountId,
    mp: Mp, mpAt: Timestamp, hp: Hp, hpAt: Timestamp
  ): IO[Unit] =
    connection.run(Update[(Double, Timestamp, Int, Timestamp, AccountId)](saveVitalsSql)
      .run((mp.toDouble, mpAt, hp.toInt, hpAt, id))).flatMap(requireOne)

  private val saveCooldownSql: String =
    """UPDATE avatars SET social_cooldown_until = GREATEST(social_cooldown_until, ?)
       WHERE account_id = ?"""
  def saveCooldown(connection: Connection, id: AccountId, until: Timestamp): IO[Unit] =
    connection.run(Update[(Timestamp, AccountId)](saveCooldownSql)
      .run((until, id))).flatMap(requireOne)

  private def requireOne(rows: Int): IO[Unit] =
    IO.raiseUnless(rows == 1)(new IllegalStateException("Expected one avatar row"))

  private def checked[A](result: Either[String, A]): IO[A] =
    IO.fromEither(result.leftMap(new IllegalStateException(_)))

  private def readRecord(row: Row): IO[AvatarRecord] =
    val (balance, mpAt, health, hpAt, delegation, until) = row
    checked(for
      mp <- Mp.parse(balance)
      hp <- Hp.parse(health)
      kind <- readDelegation(delegation)
    yield AvatarRecord(mp, mpAt, hp, hpAt, kind, until))

  private def readDelegation(raw: String): Either[String, ActorKind] = raw match
    case "human" => Right(ActorKind.Human)
    case "agent" => Right(ActorKind.Agent)
    case _ => Left("Invalid stored delegation")

  private def storedDelegation(kind: ActorKind): String = kind match
    case ActorKind.Human => "human"
    case ActorKind.Agent => "agent"
