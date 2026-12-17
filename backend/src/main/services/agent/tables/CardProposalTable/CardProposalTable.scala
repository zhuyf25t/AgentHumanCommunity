package services.agent.tables

import cats.effect.IO
import doobie.{Query, Update}
import io.circe.syntax.*
import services.agent.objects.{CardProposal, CardProposalId}
import services.identity.objects.AccountId
import services.profile.objects.CardPatch
import services.system.api.Connection
import services.system.objects.{JsonConventions, Timestamp}

object CardProposalTable:
  private type ProposalRow = (CardProposalId, String, String, Timestamp)

  private def decodeProposal(row: ProposalRow): CardProposal =
    val (id, raw, note, created) = row
    val decoded = for
      patch <- JsonConventions.decodeStrict[CardPatch](raw).left.map(_ => "Invalid patch")
      proposal <- CardProposal.checked(CardProposal(id, patch, note, created))
    yield proposal
    decoded.fold(reason => throw new IllegalStateException(reason), identity)

  private def encodePatch(patch: CardPatch): String =
    patch.asJson.noSpaces

  private val countSinceSql: String =
    """SELECT count(*)::int FROM card_proposals
       WHERE account_id = ? AND created_at > ?"""
  def countSince(connection: Connection, account: AccountId, since: Timestamp): IO[Int] =
    connection.run(Query[(AccountId, Timestamp), Int](countSinceSql).unique((account, since)))

  private val insertSql: String =
    """INSERT INTO card_proposals (id, account_id, patch, note, created_at)
       VALUES (?, ?, ?::jsonb, ?, ?)"""
  def insert(connection: Connection, account: AccountId, proposal: CardProposal): IO[Unit] =
    for
      valid <- IO.fromEither(CardProposal.checked(proposal)
        .left.map(reason => new IllegalArgumentException(reason)))
      count <- connection.run(Update[(CardProposalId, AccountId, String, String, Timestamp)](insertSql)
        .run((valid.id, account, encodePatch(valid.patch), valid.note, valid.createdAt)))
      _ <- IO.raiseUnless(count == 1)(new IllegalStateException("Expected one proposal"))
    yield ()

  private val pendingSql: String =
    """SELECT id, patch::text, note, created_at FROM card_proposals
       WHERE account_id = ? AND decided_at IS NULL
       ORDER BY created_at DESC, id DESC"""
  def pending(connection: Connection, account: AccountId): IO[List[CardProposal]] =
    connection.run(Query[AccountId, ProposalRow](pendingSql).to[List](account))
      .map(_.map(decodeProposal))

  private val lockPendingSql: String =
    """SELECT id, patch::text, note, created_at FROM card_proposals
       WHERE account_id = ? AND id = ? AND decided_at IS NULL
       FOR UPDATE"""
  def lockPending(
      connection: Connection,
      account: AccountId, id: CardProposalId
  ): IO[Option[CardProposal]] =
    connection.run(Query[(AccountId, CardProposalId), ProposalRow](lockPendingSql)
      .option((account, id))).map(_.map(decodeProposal))

  private val decideSql: String =
    """UPDATE card_proposals SET decided_at = ?, accepted = ?
       WHERE account_id = ? AND id = ? AND decided_at IS NULL"""
  def decide(
      connection: Connection,
      account: AccountId, id: CardProposalId, accept: Boolean, at: Timestamp
  ): IO[Boolean] =
    connection.run(Update[(Timestamp, Boolean, AccountId, CardProposalId)](decideSql)
      .run((at, accept, account, id))).map(_ == 1)
