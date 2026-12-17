package services.community.api

import cats.effect.IO
import services.community.objects.{GlobalChatPage, GlobalEpoch}
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, JsonConventions, Timestamp}

/** A missing or stale epoch discards the cursor, never the viewer's current speech gate. */
final case class GetGlobalChatMessage(
    account: AccountId, after: Option[Long], epoch: Option[GlobalEpoch]
)(using runtime: CommunityRuntime)
    extends APIMessage[Either[CommandError, GlobalChatPage]]:
  override def plan(connection: Connection): IO[Either[CommandError, GlobalChatPage]] =
    if after.exists(n => n < 0L || n > JsonConventions.maxSafeInteger) then
      IO.pure(Left(CommandError.Invalid("after", "Invalid global cursor")))
    else
      GetGlobalSpeechGateMessage(account).plan(connection).flatMap {
        case Left(error) => IO.pure(Left(error))
        case Right(gate) =>
          for
            now <- IO.realTimeInstant.map(Timestamp.fromInstant)
            window <- runtime.snapshot(now)
            cursor = after.filter(_ => epoch.contains(window.epoch))
            lines = window.lines.iterator.filter(row => cursor.forall(row.seq > _)).toList
            page <- IO.fromEither(GlobalChatPage.checked(GlobalChatPage(window.epoch, lines, gate))
              .left.map(new IllegalStateException(_)))
          yield Right(page)
      }
