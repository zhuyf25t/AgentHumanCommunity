package services.community.api

import cats.effect.IO
import services.community.objects.{GlobalChatPage, GlobalLineId}
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}

/** 窗口里还能找到上一条时只返后续消息。首次读取或游标过期时返回整个当前窗口。 */
final case class GetGlobalChatMessage(account: AccountId, after: Option[GlobalLineId])
    (using runtime: CommunityRuntime)
    extends APIMessage[Either[CommandError, GlobalChatPage]]:
  override def plan(connection: Connection): IO[Either[CommandError, GlobalChatPage]] =
    GetGlobalSpeechGateMessage(account).plan(connection).flatMap {
      case Left(error) => IO.pure(Left(error))
      case Right(gate) =>
        for
          now <- IO.realTimeInstant.map(Timestamp.fromInstant)
          window <- runtime.snapshot(now)
          start = after.fold(0)(id => window.lines.indexWhere(_.id == id) + 1)
          page = GlobalChatPage(window.lines.drop(start).toList, gate)
          checked <- IO.fromEither(GlobalChatPage.checked(page).left.map(new IllegalStateException(_)))
        yield Right(checked)
    }
