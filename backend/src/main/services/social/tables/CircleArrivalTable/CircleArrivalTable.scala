package services.social.tables

import cats.effect.IO
import doobie.{Query, Update}
import services.identity.objects.{AccountId, ActorKind}
import services.social.objects.{CircleId, Invitation, InvitationSubject, PendingArrival}
import services.system.api.Connection

object CircleArrivalTable:
  private val awaitEntrySql: String =
    """INSERT INTO circle_arrivals(circle_id, account_id, sender_id, agent)
       VALUES (?, ?, ?, ?)"""
  def awaitEntry(connection: Connection, id: CircleId, inv: Invitation, acceptedBy: ActorKind): IO[Unit] =
    if inv.subject != InvitationSubject.ToCircle(id) then
      IO.raiseError(new IllegalArgumentException("Invitation targets a different circle"))
    else
      val agent = acceptedBy match
        case ActorKind.Human => false
        case ActorKind.Agent => true
      connection.run(Update[(CircleId, AccountId, AccountId, Boolean)](awaitEntrySql)
        .run((id, inv.to, inv.from, agent))).flatMap(n =>
          IO.raiseUnless(n == 1)(new IllegalStateException("Missing circle arrival")))

  private val forCircleSql: String =
    """SELECT account_id, sender_id, agent FROM circle_arrivals
       WHERE circle_id = ? ORDER BY account_id"""
  private[social] def forCircle(connection: Connection, id: CircleId): IO[List[PendingArrival]] =
    connection.run(Query[CircleId, (AccountId, AccountId, Boolean)](forCircleSql).to[List](id))
      .map(_.map { case (recipient, sender, agent) =>
        PendingArrival(
          recipient = recipient,
          sender = sender,
          acceptedBy = if agent then ActorKind.Agent else ActorKind.Human
        )
      })

  private val consumeArrivalSql: String =
    "DELETE FROM circle_arrivals WHERE circle_id = ? AND account_id = ?"
  def consumeArrival(connection: Connection, id: CircleId, to: AccountId): IO[Boolean] =
    connection.run(Update[(CircleId, AccountId)](consumeArrivalSql).run((id, to))).map(_ == 1)

  private val removePairSql: String =
    """DELETE FROM circle_arrivals
       WHERE (sender_id = ? AND account_id = ?) OR (sender_id = ? AND account_id = ?)"""
  def removePair(connection: Connection, x: AccountId, y: AccountId): IO[Int] =
    connection.run(Update[(AccountId, AccountId, AccountId, AccountId)](removePairSql).run((x, y, y, x)))

  private val clearCircleSql: String =
    "DELETE FROM circle_arrivals WHERE circle_id = ?"
  def clearCircle(connection: Connection, id: CircleId): IO[Int] =
    connection.run(Update[CircleId](clearCircleSql).run(id))
