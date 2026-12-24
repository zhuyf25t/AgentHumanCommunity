package services.community.api

import cats.effect.IO
import java.util.UUID
import services.community.objects.{GlobalLine, GlobalLineId, GlobalSpeechGate, GlobalText}
import services.community.utils.GlobalChatBuffer
import services.identity.objects.{Actor, ActorKind}
import services.system.api.{APIMessage, Connection, LiveCapable, Transactions}
import services.system.objects.{CommandError, ForbiddenReason, Timestamp}

/** 先检查发言资格，再把消息追加到公屏。 */
final case class SayGlobalMessage(actor: Actor, text: GlobalText)
    (using runtime: CommunityRuntime, tx: Transactions)
    extends APIMessage[Either[CommandError, GlobalLine]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, GlobalLine]] =
    if actor.via != ActorKind.Human then
      IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
    else
      tx.run(GetGlobalSpeechGateMessage(actor.account.id)).flatMap {
        case Left(error) => IO.pure(Left(error))
        case Right(GlobalSpeechGate.Muted(_)) =>
          IO.pure(Left(CommandError.Forbidden(ForbiddenReason.Muted)))
        case Right(GlobalSpeechGate.NewAccount(_)) =>
          IO.pure(Left(CommandError.Forbidden(ForbiddenReason.NewAccount)))
        case Right(GlobalSpeechGate.Allowed) =>
          for
            now <- IO.realTimeInstant.map(Timestamp.fromInstant)
            tick <- IO.monotonic
            id <- IO(GlobalLineId(UUID.randomUUID()))
            line = GlobalLine(id, actor.account.id, actor.account.handle, text, now)
            result <- runtime.window.modify(GlobalChatBuffer.append(_, line, tick.toMillis))
          yield result
      }
