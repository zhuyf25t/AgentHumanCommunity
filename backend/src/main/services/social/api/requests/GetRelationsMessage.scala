package services.social.api

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.social.objects.Relations
import services.social.tables.{BlockTable, CircleTable, FriendshipTable, GroupTable, InvitationTable}
import services.social.utils.FriendshipRules
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.WorldRuntime

/** One reference time for visible friendships and both directions of delivered requests. */
final case class GetRelationsMessage(account: AccountId)(using world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, Relations]]:
  override def plan(connection: Connection): IO[Either[CommandError, Relations]] =
    for
      now <- IO.realTimeInstant.map(Timestamp.fromInstant)
      rows <- FriendshipTable.forMember(connection, account, now)
      friends <- FriendshipRules.withProgress(connection, account, rows, world.gameRules)
      circles <- CircleTable.forMember(connection, account)
      groups <- GroupTable.forMember(connection, account)
      active <- InvitationTable.active(connection, account, now)
      blocked <- BlockTable.forMember(connection, account)
      incoming = active.filter(_.to == account)
      outgoing = active.filter(_.from == account)
      _ <- IO.raiseUnless(incoming.size + outgoing.size == active.size &&
        active.forall(_.expiresAt.forall(now.isBefore)))(
        new IllegalStateException("Mismatched relationship requests"))
      result <- IO.fromEither(Relations.checked(
        Relations(friends, circles, groups, incoming, outgoing, blocked))
        .leftMap(new IllegalStateException(_)))
    yield Right(result)
