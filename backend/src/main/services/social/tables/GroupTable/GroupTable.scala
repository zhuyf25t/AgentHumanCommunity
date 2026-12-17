package services.social.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import doobie.implicits.*
import services.chat.objects.{AccessMode, ConversationId}
import services.identity.objects.AccountId
import services.social.objects.{ChannelName, CircleId, Group, GroupId, GroupPhase}
import services.system.api.Connection
import services.system.objects.Timestamp

object GroupTable:
  private type Row = (
    GroupId, ConversationId, String, AccountId, Option[Timestamp],
    Option[Int], Option[Timestamp], List[AccountId]
  )

  private def decodePhase(
    deadline: Option[Timestamp], needed: Option[Int], dissolvedAt: Option[Timestamp]
  ): Either[String, GroupPhase] =
    (deadline, needed, dissolvedAt) match
      case (Some(at), Some(n), None) if n > 0 => Right(GroupPhase.Voting(at, n))
      case (None, None, None) => Right(GroupPhase.Active)
      case (None, None, Some(_)) => Right(GroupPhase.Dissolved)
      case _ => Left("Inconsistent group phase")

  private def decodeGroup(row: Row): Either[String, Group] =
    val (id, chat, raw, owner, deadline, needed, dissolvedAt, members) = row
    for
      name <- ChannelName.parse(raw)
      phase <- decodePhase(deadline, needed, dissolvedAt)
      group <- Group.checked(Group(id, chat, name, owner, members, phase))
    yield group

  private def read(row: Row): IO[Group] =
    IO.fromEither(decodeGroup(row).leftMap(reason => new IllegalStateException(reason)))

  private def exactlyOne(update: IO[Int]): IO[Unit] =
    update.flatMap(n => IO.raiseUnless(n == 1)(new IllegalStateException("Expected one group row")))

  private val forMemberSql: String =
    """SELECT g.id, g.conversation_id, g.name, g.owner_id, g.vote_deadline, g.vote_needed, g.dissolved_at,
           ARRAY(SELECT m.account_id FROM group_members m
                 WHERE m.group_id = g.id ORDER BY m.joined_at, m.join_seq) AS members
    FROM groups g
    WHERE EXISTS (SELECT 1 FROM group_members p WHERE p.group_id = g.id AND p.account_id = ?)
    ORDER BY g.created_at, g.id"""
  def forMember(connection: Connection, me: AccountId): IO[List[Group]] =
    connection.run(Query[AccountId, Row](forMemberSql).to[List](me)).flatMap(_.traverse(read))

  private val getSql: String =
    """SELECT g.id, g.conversation_id, g.name, g.owner_id, g.vote_deadline, g.vote_needed, g.dissolved_at,
           ARRAY(SELECT m.account_id FROM group_members m
                 WHERE m.group_id = g.id ORDER BY m.joined_at, m.join_seq) AS members
    FROM groups g
    WHERE g.id = ?"""
  def get(connection: Connection, id: GroupId): IO[Option[Group]] =
    connection.run(Query[GroupId, Row](getSql).option(id)).flatMap(_.traverse(read))

  private val lockSql: String =
    """SELECT id FROM groups WHERE id = ? FOR UPDATE"""
  def lock(connection: Connection, id: GroupId): IO[Option[Group]] =
    // READ COMMITTED needs a fresh statement after waiting for a concurrent join.
    connection.run(Query[GroupId, GroupId](lockSql).option(id)).flatMap {
      case None => IO.pure(None)
      case Some(found) => get(connection, found)
    }

  private val votingSql: String =
    """SELECT EXISTS (
      SELECT 1 FROM groups WHERE origin_circle_id = ? AND vote_deadline IS NOT NULL
    )"""
  def voting(connection: Connection, id: CircleId): IO[Boolean] =
    connection.run(Query[CircleId, Boolean](votingSql).unique(id))

  private val dueSql: String =
    """SELECT g.id FROM groups g
    WHERE g.vote_deadline IS NOT NULL AND (
      g.vote_deadline <= ? OR NOT EXISTS (
        SELECT 1 FROM invitations i WHERE i.subject = 'group' AND i.subject_id = g.id
      )
    ) ORDER BY g.id"""
  def due(connection: Connection, now: Timestamp): IO[List[GroupId]] =
    connection.run(Query[Timestamp, GroupId](dueSql).to[List](now))

  private val originChatSql: String =
    """SELECT c.conversation_id FROM groups g JOIN circles c ON c.id = g.origin_circle_id
    WHERE g.id = ?"""
  def originChat(connection: Connection, id: GroupId): IO[ConversationId] =
    connection.run(Query[GroupId, ConversationId](originChatSql).unique(id))

  private val createSql: String =
    """INSERT INTO groups(id, conversation_id, name, owner_id, origin_circle_id, created_at,
                       vote_deadline, vote_needed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)"""
  def create(
    connection: Connection,
    group: Group,
    circle: CircleId,
    deadline: Timestamp,
    needed: Int,
    now: Timestamp
  ): IO[Unit] =
    if group.phase != GroupPhase.Voting(deadline, needed) || needed < 1 then
      IO.raiseError(new IllegalArgumentException("Candidate group phase does not match the ballot"))
    else
      type Params = (GroupId, ConversationId, String, AccountId, CircleId, Timestamp, Timestamp, Int)
      val params: Params =
        (group.id, group.conversation, group.name.text, group.owner, circle, now, deadline, needed)
      exactlyOne(connection.run(Update[Params](createSql).run(params)))

  private val ownerSql: String =
    """UPDATE groups g SET owner_id = ? WHERE g.id = ?
      AND EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.account_id = ?)"""
  def owner(connection: Connection, id: GroupId, account: AccountId): IO[Unit] =
    exactlyOne(connection.run(Update[(AccountId, GroupId, AccountId)](ownerSql).run((account, id, account))))

  private val activateSql: String =
    """UPDATE groups SET vote_deadline = NULL, vote_needed = NULL
    WHERE id = ? AND vote_deadline IS NOT NULL AND dissolved_at IS NULL"""
  def activate(connection: Connection, id: GroupId): IO[Unit] =
    exactlyOne(connection.run(Update[GroupId](activateSql).run(id)))

  private val dissolveSql: String =
    """UPDATE groups SET dissolved_at = ?
    WHERE id = ? AND vote_deadline IS NULL AND dissolved_at IS NULL"""
  def dissolve(connection: Connection, id: GroupId, now: Timestamp): IO[Unit] =
    exactlyOne(connection.run(Update[(Timestamp, GroupId)](dissolveSql).run((now, id))))

  private val lockByConversationSql: String =
    """SELECT id FROM groups WHERE conversation_id = ? FOR UPDATE"""
  def lockByConversation(connection: Connection, conversation: ConversationId): IO[Boolean] =
    connection.run(Query[ConversationId, GroupId](lockByConversationSql).option(conversation)).map(_.isDefined)

  private val allowedSql: String =
    """SELECT g.id FROM groups g JOIN group_members m ON m.group_id = g.id
    WHERE g.conversation_id = ? AND m.account_id = ? AND g.vote_deadline IS NULL
      AND (NOT ?::boolean OR g.dissolved_at IS NULL)"""
  def allowed(
    connection: Connection,
    me: AccountId,
    conversation: ConversationId,
    mode: AccessMode
  ): IO[Option[GroupId]] =
    val params = (conversation, me, mode == AccessMode.Write)
    connection.run(Query[(ConversationId, AccountId, Boolean), GroupId](allowedSql).option(params))

  private val isActiveChatSql: String =
    """SELECT EXISTS (
      SELECT 1 FROM groups WHERE conversation_id = ?
        AND vote_deadline IS NULL AND dissolved_at IS NULL
    )"""
  def isActiveChat(connection: Connection, conversation: ConversationId): IO[Boolean] =
    connection.run(Query[ConversationId, Boolean](isActiveChatSql).unique(conversation))

  private val audienceSql: String =
    """SELECT m.account_id FROM groups g JOIN group_members m ON m.group_id = g.id
    WHERE g.conversation_id = ? AND g.vote_deadline IS NULL ORDER BY m.account_id"""
  def audience(connection: Connection, conversation: ConversationId): IO[List[AccountId]] =
    connection.run(Query[ConversationId, AccountId](audienceSql).to[List](conversation))
