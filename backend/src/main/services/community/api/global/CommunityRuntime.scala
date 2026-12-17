package services.community.api

import cats.effect.{IO, Ref, Resource}
import java.util.UUID
import scala.concurrent.duration.*
import services.community.objects.{GlobalEpoch, GlobalLine, GlobalWindow}
import services.community.utils.GlobalChatBuffer
import services.system.objects.Timestamp

/** One ephemeral channel per running world. Its ticker and messages have the same lifetime. */
final class CommunityRuntime private[community] (
    private[community] val window: Ref[IO, GlobalWindow]
):
  private[community] def snapshot(now: Timestamp): IO[GlobalWindow] =
    IO.monotonic.flatMap { tick =>
      window.updateAndGet(GlobalChatBuffer.prune(_, now, tick.toMillis))
    }

  private[community] def cleanup: IO[Unit] =
    IO.realTimeInstant.flatMap(now => snapshot(Timestamp.fromInstant(now))).void

object CommunityRuntime:
  def resource: Resource[IO, CommunityRuntime] =
    for
      epoch <- Resource.eval(IO(UUID.randomUUID()).map(GlobalEpoch.fromGenerated))
      initial = GlobalWindow(epoch, GlobalLine.firstSeq, Vector.empty, Map.empty)
      ref <- Resource.eval(Ref.of[IO, GlobalWindow](initial))
      runtime = new CommunityRuntime(ref)
      _ <- (IO.sleep(1.minute) *> runtime.cleanup).foreverM.background
    yield runtime
