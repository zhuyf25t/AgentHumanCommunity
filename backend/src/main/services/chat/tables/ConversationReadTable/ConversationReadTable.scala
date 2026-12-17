package services.chat.tables

import cats.effect.IO
import doobie.Query
import services.chat.objects.{ConversationId, MessageSeq}
import services.identity.objects.AccountId
import services.system.api.Connection

object ConversationReadTable:
  // Bound by the current tail and merge against the latest value under the row lock.
  private val advanceSql: String =
    """INSERT INTO conversation_reads (account_id, conversation_id, last_read_seq)
       SELECT ?, ?, LEAST(?::bigint, COALESCE(MAX(seq), 0))
       FROM messages WHERE conversation_id = ?
       ON CONFLICT (account_id, conversation_id) DO UPDATE
       SET last_read_seq = GREATEST(conversation_reads.last_read_seq, EXCLUDED.last_read_seq)
       RETURNING last_read_seq"""
  def advance(
    connection: Connection, account: AccountId, id: ConversationId, upTo: MessageSeq
  ): IO[MessageSeq] =
    connection.run(
      Query[(AccountId, ConversationId, MessageSeq, ConversationId), MessageSeq](advanceSql)
        .unique((account, id, upTo, id))
    )
