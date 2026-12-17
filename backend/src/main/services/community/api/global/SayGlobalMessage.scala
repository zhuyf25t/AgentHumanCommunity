package services.community.api

import cats.effect.IO
import services.community.objects.{GlobalLine, GlobalSpeechGate, GlobalText}
import services.community.utils.GlobalChatBuffer
import services.identity.objects.{Actor, ActorKind}
import services.system.api.{APIMessage, Connection, LiveCapable, Transactions}
import services.system.objects.{CommandError, ForbiddenReason, Timestamp}

/** Release the short gate transaction before allocating the sequence in shared memory. */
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
            result <- runtime.window.modify(GlobalChatBuffer.append(_, actor, text, now, tick.toMillis))
          yield result
      }
