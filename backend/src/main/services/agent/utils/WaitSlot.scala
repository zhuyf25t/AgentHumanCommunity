package services.agent.utils

import cats.effect.{IO, Resource}
import fs2.concurrent.SignallingRef
import scala.concurrent.duration.*
import services.agent.objects.AgentMailbox
import services.system.objects.{CommandError, ConflictReason}

private[agent] object WaitSlot:
  private[agent] def reserve(
    box: SignallingRef[IO, AgentMailbox], after: Long, timeout: Int, reset: Boolean
  ): Resource[IO, Either[CommandError, Option[FiniteDuration => IO[Unit]]]] =
    val register: IO[Either[CommandError, Option[FiniteDuration => IO[Unit]]]] =
      box.modify { mail =>
        if mail.waiting then
          (mail, Left(CommandError.Conflict(ConflictReason.WaitAlreadyPending)))
        else if reset || timeout <= 0 || after != mail.buffer.cursor then
          (mail, Right(None))
        else
          val cursor = mail.buffer.cursor
          val gateEpoch = mail.gateEpoch
          val wait: FiniteDuration => IO[Unit] = remaining =>
            if remaining <= Duration.Zero then IO.unit
            else
              val changed = box.discrete.find { m =>
                m.buffer.cursor != cursor || m.gateEpoch != gateEpoch
              }.compile.drain
              IO.race(IO.sleep(remaining), changed).void
          (mail.copy(waiting = true), Right(Some(wait)))
      }
    Resource.make(register) {
      case Right(Some(_)) => box.update(_.copy(waiting = false))
      case _ => IO.unit
    }
