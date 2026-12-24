package services.social.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Query0, Update}
import services.chat.objects.{ConversationId, ConversationKind}
import services.identity.objects.{AccountId, ActorKind}
import services.social.objects.{ChannelName, Circle, CircleId, CirclePhase}
import services.system.api.Connection
import services.system.objects.{IdempotencyKey, Timestamp}
import services.world.objects.{Location, SceneId, Tile}

object CircleTable:
  private type Row = (CircleId, ConversationId, AccountId, SceneId, Int, Int, String,
    String, Option[Timestamp], List[AccountId], Timestamp)

  private def decodePhase(value: String, deadline: Option[Timestamp]): Either[String, CirclePhase] =
    (value, deadline) match
      case ("proposed", Some(at)) => Right(CirclePhase.Proposed(at))
      case ("settled", None) => Right(CirclePhase.Settled)
      case ("dissolved", None) => Right(CirclePhase.Dissolved)
      case _ => Left("Invalid stored circle phase")

  private def encodePhase(phase: CirclePhase): (String, Option[Timestamp]) = phase match
    case CirclePhase.Proposed(at) => ("proposed", Some(at))
    case CirclePhase.Settled => ("settled", None)
    case CirclePhase.Dissolved => ("dissolved", None)

  private def decodeCircle(row: Row): Either[String, (Circle, Timestamp)] =
    val (id, chat, creator, scene, x, y, raw, phaseKey, deadline, members, created) = row
    for
      name <- ChannelName.parse(raw)
      phase <- decodePhase(phaseKey, deadline)
    yield (Circle(id, chat, creator, Location(scene, Tile(x, y)), name, phase, members), created)

  private def read(row: Row): IO[(Circle, Timestamp)] =
    IO.fromEither(decodeCircle(row).leftMap(message => new IllegalStateException(message)))

  private def readOption(row: Option[Row]): IO[Option[Circle]] =
    row.traverse(value => read(value).map(_._1))

  private def requireOne(n: Int): IO[Unit] =
    IO.raiseUnless(n == 1)(new IllegalStateException("Expected one circle write"))

  private val selectSql: String =
    """SELECT c.id, c.conversation_id, c.creator_id, c.scene_id, c.center_x, c.center_y,
              c.name, c.phase, c.deadline,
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

  private val expiredProposalsSql =
    """SELECT id FROM circles WHERE phase = 'proposed' AND deadline <= ? ORDER BY deadline, id"""
  def expiredProposals(connection: Connection, now: Timestamp): IO[List[CircleId]] =
    connection.run(Query[Timestamp, CircleId](expiredProposalsSql).to[List](now))

  private val oldSettledSql =
    """SELECT id, conversation_id FROM circles WHERE phase = 'settled' AND created_at <= ? ORDER BY id"""
  def oldSettled(connection: Connection, cutoff: Timestamp): IO[List[(CircleId, ConversationId)]] =
    connection.run(Query[Timestamp, (CircleId, ConversationId)](oldSettledSql).to[List](cutoff))

  private val liveCirclesSql = selectSql + "WHERE c.phase <> 'dissolved' ORDER BY c.created_at, c.id"
  def liveCircles(connection: Connection): IO[List[(Circle, Timestamp)]] =
    connection.run(Query0[Row](liveCirclesSql, None).to[List]).flatMap(_.traverse(read))

  private val inSceneSql = selectSql +
    "WHERE c.phase <> 'dissolved' AND c.scene_id = ? ORDER BY c.created_at, c.id"
  def inScene(connection: Connection, scene: SceneId): IO[List[Circle]] =
    connection.run(Query[SceneId, Row](inSceneSql).to[List](scene))
      .flatMap(_.traverse(row => read(row).map(_._1)))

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

  private val setPhaseSql = "UPDATE circles SET phase = ?, deadline = ? WHERE id = ?"
  def setPhase(connection: Connection, id: CircleId, phase: CirclePhase): IO[Unit] =
    val (key, deadline) = encodePhase(phase)
    connection.run(Update[(String, Option[Timestamp], CircleId)](
      setPhaseSql).run((key, deadline, id))).flatMap(requireOne)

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

  private val createdAtSql = "SELECT created_at FROM circles WHERE id = ?"
  private[social] def createdAt(connection: Connection, id: CircleId): IO[Timestamp] =
    connection.run(Query[CircleId, Timestamp](createdAtSql).unique(id))
