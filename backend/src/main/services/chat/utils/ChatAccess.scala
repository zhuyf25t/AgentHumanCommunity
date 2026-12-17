package services.chat.utils

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.system.api.Connection
import services.system.objects.CommandError

private[chat] object ChatAccess:
  // The gateway retains its account lock and checks expiry again before commit.
  private[chat] def agentGate(
    connection: Connection, actor: Actor
  )(using RealtimeRuntime): EitherT[IO, CommandError, Unit] =
    actor.via match
      case ActorKind.Human => EitherT.rightT(())
      case ActorKind.Agent =>
        EitherT(GateMessage(actor.account.id).plan(connection)).flatMap { gate =>
          EitherT.cond[IO](gate.blockers.isEmpty, (), CommandError.Paused(gate.blockers))
        }
