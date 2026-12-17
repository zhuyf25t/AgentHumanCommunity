package services.social.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Query0, Update}
import services.chat.objects.{ConversationId, ConversationKind}
import services.identity.objects.{AccountId, ActorKind}
import services.social.objects.{ChannelName, Circle, CircleId, CirclePhase, Openness}
import services.system.api.Connection
import services.system.objects.{IdempotencyKey, Timestamp}
import services.world.objects.{Location, SceneId, Tile}

object CircleTable:
  private type Row = (CircleId, ConversationId, AccountId, SceneId, Int, Int, String,
    String, Option[Timestamp], Option[String], List[AccountId], Timestamp)

  private def decodePhase(value: String, deadline: Option[Timestamp],
      openness: Option[String]): Either[String, CirclePhase] =
    (value, deadline, openness) match
      case ("proposed", Some(at), None)     => Right(CirclePhase.Proposed(at))
      case ("forming", Some(at), None)      => Right(CirclePhase.Forming(at))
      case ("settled", None, Some("open"))  => Right(CirclePhase.Settled(Openness.Open))
      case ("settled", None, Some("closed")) => Right(CirclePhase.Settled(Openness.Closed))
      case ("dissolved", None, None)        => Right(CirclePhase.Dissolved)
      case _                               => Left("Invalid stored circle phase")

  private def encodePhase(phase: CirclePhase): (String, Option[Timestamp], Option[String]) =
    phase match
      case CirclePhase.Proposed(at)             => ("proposed", Some(at), None)
      case CirclePhase.Forming(at)              => ("forming", Some(at), None)
      case CirclePhase.Settled(Openness.Open)   => ("settled", None, Some("open"))
      case CirclePhase.Settled(Openness.Closed) => ("settled", None, Some("closed"))
      case CirclePhase.Dissolved                => ("dissolved", None, None)

  private def decodeCircle(row: Row): Either[String, (Circle, Timestamp)] =
    val (id, chat, creator, scene, x, y, raw, phaseKey, deadline, openness, members, created) = row
    for
      name <- ChannelName.parse(raw)
      phase <- decodePhase(phaseKey, deadline, openness)
    yield (Circle(id, chat, creator, Location(scene, Tile(x, y)), name, phase, members), created)

  private def read(row: Row): IO[(Circle, Timestamp)] =
    IO.fromEither(decodeCircle(row).leftMap(message => new IllegalStateException(message)))

  private def readOption(row: Option[Row]): IO[Option[Circle]] =
    row.traverse(value => read(value).map(_._1))

  private def requireOne(n: Int): IO[Unit] =
    IO.raiseUnless(n == 1)(new IllegalStateException("Expected one circle write"))

  private val selectSql: String =
    """SELECT c.id, c.conversation_id, c.creator_id, c.scene_id, c.center_x, c.center_y,
              c.name, c.phase, c.deadline, c.openness,
              ARRAY(SELECT m.account_id FROM circle_members m
                    WHERE m.circle_id = c.id
                    ORDER BY m.joined_at, (m.account_id = c.creator_id) DESC, m.account_id),
              c.created_at
       FROM circles c """

  private val byKeySql = selectSql + "WHERE c.creator_id = ? AND c.idempotency_key = ?"
  def byKey(connection: Connection, creator: AccountId, key: IdempotencyKey): IO[Option[Circle]] =
    connection.run(Query[(AccountId, IdempotencyKey), Row](byKeySql).option((creator, key)))
      .flatMap(readOption)

  private val byConversationSql = selectSql + "WHERE c.conversation_id = ?"
  def byConversation(connection: Connection, conversation: ConversationId): IO[Option[Circle]] =
    connection.run(Query[ConversationId, Row](byConversationSql).option(conversation)).flatMap(readOption)

  private val getSql = selectSql + "WHERE c.id = ?"
  def get(connection: Connection, id: CircleId): IO[Option[Circle]] =
    connection.run(Query[CircleId, Row](getSql).option(id)).flatMap(readOption)

  private val lockSql = "SELECT id FROM circles WHERE id = ? FOR UPDATE"
  def lock(connection: Connection, id: CircleId): IO[Option[Circle]] =
    // A fresh READ COMMITTED statement sees membership changes committed while we waited.
    connection.run(Query[CircleId, CircleId](lockSql).option(id)).flatMap {
      case Some(locked) => get(connection, locked)
      case None => IO.pure(None)
    }

  private val liveCirclesSql = selectSql + "WHERE c.phase <> 'dissolved' ORDER BY c.created_at, c.id"
  def liveCircles(connection: Connection): IO[List[(Circle, Timestamp)]] =
    connection.run(Query0[Row](liveCirclesSql, None).to[List]).flatMap(_.traverse(read))

  private val inSceneSql = selectSql +
    "WHERE c.phase <> 'dissolved' AND c.scene_id = ? ORDER BY c.created_at, c.id"
  def inScene(connection: Connection, scene: SceneId): IO[List[Circle]] =
    connection.run(Query[SceneId, Row](inSceneSql).to[List](scene))
      .flatMap(_.traverse(row => read(row).map(_._1)))

  private val unpausedInSceneSql =
    """SELECT EXISTS(SELECT 1 FROM circles
       WHERE scene_id = ? AND phase <> 'dissolved' AND paused_at IS NULL)"""
  def unpausedInScene(connection: Connection, scene: SceneId): IO[Boolean] =
    connection.run(Query[SceneId, Boolean](unpausedInSceneSql).unique(scene))

  private val forMemberSql = selectSql +
    """WHERE c.phase <> 'dissolved'
       AND EXISTS (SELECT 1 FROM circle_members p WHERE p.circle_id = c.id AND p.account_id = ?)
       ORDER BY c.created_at, c.id"""
  def forMember(connection: Connection, me: AccountId): IO[List[Circle]] =
    connection.run(Query[AccountId, Row](forMemberSql).to[List](me))
      .flatMap(_.traverse(row => read(row).map(_._1)))

  private val createSql =
    """INSERT INTO circles (id, conversation_id, creator_id, created_by_agent, scene_id,
                            center_x, center_y, name, phase, deadline, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?)"""
  def create(connection: Connection, circle: Circle, key: IdempotencyKey,
      via: ActorKind, at: Timestamp): IO[Unit] =
    circle.phase match
      case CirclePhase.Proposed(deadline) =>
        val center = circle.center
        connection.run(Update[(CircleId, ConversationId, AccountId, Boolean, SceneId, Int, Int,
          String, Timestamp, IdempotencyKey, Timestamp)](createSql).run((
          circle.id, circle.conversation, circle.creator, via == ActorKind.Agent, center.scene,
          center.tile.x, center.tile.y, circle.name.text, deadline, key, at
        ))).flatMap(requireOne)
      case _ => IO.raiseError(new IllegalArgumentException("A new circle must be proposed"))

  private val setPhaseSql =
    """UPDATE circles SET phase = ?, deadline = ?, openness = ?,
       paused_at = CASE WHEN ? = 'dissolved' THEN NULL ELSE paused_at END,
       idle_since = CASE WHEN ? = 'dissolved' THEN NULL ELSE idle_since END WHERE id = ?"""
  def setPhase(connection: Connection, id: CircleId, phase: CirclePhase): IO[Unit] =
    val (key, deadline, openness) = encodePhase(phase)
    connection.run(Update[(String, Option[Timestamp], Option[String], String, String, CircleId)](
      setPhaseSql).run((key, deadline, openness, key, key, id))).flatMap(requireOne)

  private val renameSql = "UPDATE circles SET name = ? WHERE id = ?"
  def rename(connection: Connection, id: CircleId, name: ChannelName): IO[Unit] =
    connection.run(Update[(String, CircleId)](renameSql).run((name.text, id))).flatMap(requireOne)

  private val readableSql =
    """SELECT c.conversation_id, c.id
       FROM circles c JOIN circle_members m ON m.circle_id = c.id
       WHERE m.account_id = ? ORDER BY c.conversation_id"""
  def readable(connection: Connection, me: AccountId): IO[List[(ConversationId, ConversationKind)]] =
    connection.run(Query[AccountId, (ConversationId, CircleId)](readableSql).to[List](me))
      .map(_.map { case (conversation, id) => (conversation, ConversationKind.InCircle(id)) })

  private val audienceSql =
    """SELECT m.account_id FROM circles c JOIN circle_members m ON m.circle_id = c.id
       WHERE c.conversation_id = ? ORDER BY m.account_id"""
  def audience(connection: Connection, conversation: ConversationId): IO[List[AccountId]] =
    connection.run(Query[ConversationId, AccountId](audienceSql).to[List](conversation))

  private val agentCreationsSql =
    """SELECT created_at FROM circles
       WHERE creator_id = ? AND created_by_agent
         AND created_at > ?::timestamptz - interval '60 minutes'
         AND created_at <= ? ORDER BY created_at"""
  def agentCreationsSinceHour(connection: Connection, creator: AccountId,
      now: Timestamp): IO[List[Timestamp]] =
    connection.run(Query[(AccountId, Timestamp, Timestamp), Timestamp](agentCreationsSql)
      .to[List]((creator, now, now)))

  private val pauseSql =
    """UPDATE circles SET paused_at = ?
       WHERE id = ? AND paused_at IS NULL AND phase <> 'dissolved'"""
  def pause(connection: Connection, id: CircleId, since: Timestamp): IO[Unit] =
    connection.run(Update[(Timestamp, CircleId)](pauseSql).run((since, id))).void

  private val pausedAtSql = "SELECT paused_at FROM circles WHERE id = ?"
  private[social] def pausedAt(connection: Connection, id: CircleId): IO[Option[Timestamp]] =
    connection.run(Query[CircleId, Option[Timestamp]](pausedAtSql).unique(id))

  private val resumeSql =
    """UPDATE circles
       SET deadline = deadline + (?::timestamptz - paused_at),
           idle_since = LEAST(paused_at, GREATEST(idle_since, ?::timestamptz))
                        + (?::timestamptz - paused_at),
           paused_at = NULL
       WHERE id = ? AND paused_at IS NOT NULL AND phase <> 'dissolved'"""
  def resume(connection: Connection, id: CircleId, at: Timestamp, lastActivity: Timestamp): IO[Unit] =
    pausedAt(connection, id).flatMap {
      case Some(since) if at.isBefore(since) =>
        IO.raiseError(new IllegalArgumentException("Resume time before circle pause"))
      case _ =>
        connection.run(Update[(Timestamp, Timestamp, Timestamp, CircleId)](resumeSql)
          .run((at, lastActivity, at, id))).void
    }

  private val idleSinceSql = "SELECT idle_since FROM circles WHERE id = ?"
  def idleSince(connection: Connection, id: CircleId): IO[Option[Timestamp]] =
    connection.run(Query[CircleId, Option[Timestamp]](idleSinceSql).unique(id))

  private val createdAtSql = "SELECT created_at FROM circles WHERE id = ?"
  private[social] def createdAt(connection: Connection, id: CircleId): IO[Timestamp] =
    connection.run(Query[CircleId, Timestamp](createdAtSql).unique(id))
