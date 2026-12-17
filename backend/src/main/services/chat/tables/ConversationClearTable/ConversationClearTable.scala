package services.chat.tables

import cats.effect.IO
import doobie.Query
import services.chat.objects.{ConversationId, MessageSeq}
import services.identity.objects.AccountId
import services.system.api.Connection

object ConversationClearTable:
  // Bound by the current tail and merge against the latest value under the row lock.
  private val advanceSql: String =
    """INSERT INTO conversation_clears (account_id, conversation_id, cleared_seq)
       SELECT ?, ?, LEAST(?::bigint, COALESCE(MAX(seq), 0))
       FROM messages WHERE conversation_id = ?
       ON CONFLICT (account_id, conversation_id) DO UPDATE
       SET cleared_seq = GREATEST(conversation_clears.cleared_seq, EXCLUDED.cleared_seq)
       RETURNING cleared_seq"""
  def advance(
    connection: Connection, account: AccountId, id: ConversationId, upTo: MessageSeq
  ): IO[MessageSeq] =
    connection.run(
      Query[(AccountId, ConversationId, MessageSeq, ConversationId), MessageSeq](advanceSql)
        .unique((account, id, upTo, id))
    )

  private val clearedForSql: String =
    """SELECT conversation_id, cleared_seq
       FROM conversation_clears
       WHERE account_id = ? AND conversation_id = ANY(?::uuid[])"""
  def clearedFor(
    connection: Connection, account: AccountId, rooms: List[ConversationId]
  ): IO[Map[ConversationId, MessageSeq]] =
    if rooms.isEmpty then IO.pure(Map.empty)
    else connection.run(
      Query[(AccountId, List[ConversationId]), (ConversationId, MessageSeq)](clearedForSql)
        .to[List]((account, rooms.distinct))
    ).map(_.toMap)
