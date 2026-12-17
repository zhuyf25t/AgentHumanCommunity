package services.chat.tables

import cats.effect.IO
import doobie.{Query, Update}
import services.chat.objects.{ConversationCategory, ConversationId}
import services.system.api.Connection
import services.system.objects.Timestamp

object ConversationTable:
  private val createSql: String =
    "INSERT INTO conversations (id, kind, created_at) VALUES (?, ?, ?)"
  def create(
    connection: Connection, id: ConversationId, category: ConversationCategory, at: Timestamp
  ): IO[Unit] =
    val kind = category match
      case ConversationCategory.Direct => "direct"
      case ConversationCategory.Circle => "circle"
      case ConversationCategory.Group  => "group"
    connection.run(Update[(ConversationId, String, Timestamp)](createSql).run((id, kind, at)))
      .flatMap(count => IO.raiseUnless(count == 1)(new IllegalStateException("Conversation not created")))

  private val existsSql: String = "SELECT EXISTS (SELECT 1 FROM conversations WHERE id = ?)"
  def exists(connection: Connection, id: ConversationId): IO[Boolean] =
    connection.run(Query[ConversationId, Boolean](existsSql).unique(id))

  private val lockSql: String = "SELECT id FROM conversations WHERE id = ? FOR UPDATE"
  def lock(connection: Connection, id: ConversationId): IO[Boolean] =
    connection.run(Query[ConversationId, ConversationId](lockSql).option(id)).map(_.isDefined)

  private val deleteGroupSql: String =
    "DELETE FROM conversations WHERE id = ? AND kind = 'group'"
  def deleteGroup(connection: Connection, id: ConversationId): IO[Boolean] =
    connection.run(Update[ConversationId](deleteGroupSql).run(id)).map(_ == 1)
