package services.realtime.api

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.realtime.objects.ServerFrame
import services.realtime.utils.{PresenceSync, RosterView}
import services.system.api.{APIMessage, Connection, LiveCapable}
import services.system.objects.{CommandError, ConflictReason}
import services.world.api.{GetVisibleTilesMessage, GetWalkProgressMessage, WorldRuntime}
import services.world.objects.{AvatarView, AvatarRevision}

/** Share the visibility calculation across this account's eligible tabs.
  * A version race requests a fresh projection after the transaction releases its locks. */
private[realtime] final case class ProjectRosterMessage(
  account: AccountId, expected: AvatarRevision, avatars: List[AvatarView]
)(using realtime: RealtimeRuntime) extends APIMessage[Either[CommandError, Set[AccountId]]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Set[AccountId]]] =
    given WorldRuntime = realtime.world
    val retry = Set(account)
    for
      _ <- realtime.lock(connection, account)
      state <- realtime.state.get
      pages <- realtime.now.flatMap(state.spatial(account, _))
      result <- if pages.isEmpty then IO.pure(Right(Set.empty[AccountId]))
        else (state.published.get(account), avatars.find(_.accountId == account)) match
          case (Some(gate), Some(viewer)) if gate.presence.revision == expected &&
            gate.presence.scene.contains(viewer.location.scene) =>
            GetWalkProgressMessage(account).plan(connection).flatMap {
              case Left(CommandError.Conflict(ConflictReason.NotInWorld)) => IO.pure(Right(retry))
              case Left(error) => IO.pure(Left(error))
              case Right(walk) if !PresenceSync.matches(account, gate, walk) => IO.pure(Right(retry))
              case Right(walk) =>
                def enqueue(frames: List[ServerFrame]): IO[Unit] =
                  connection.afterCommit(pages.traverse_ { case (tab, peer) =>
                    peer.deliver(peer.out.motion(PresenceSync.status(tab, walk)) *>
                      peer.out.batch(frames).whenA(frames.nonEmpty))
                  })
                if viewer.location != walk.self.avatar.location then enqueue(Nil).as(Right(Set.empty[AccountId]))
                else GetVisibleTilesMessage(viewer.location).plan(connection).flatMap {
                  case Left(error) => IO.pure(Left(error))
                  case Right(tiles) =>
                    val visible = RosterView.visible(viewer, tiles, avatars)
                    enqueue(List(ServerFrame.Roster(expected, visible))).as(Right(Set.empty[AccountId]))
                }
            }
          case _ => IO.pure(Right(retry))
    yield result
