package services.community.api

import cats.effect.{IO, Ref, Resource}
import scala.concurrent.duration.*
import services.community.objects.GlobalWindow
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
      ref <- Resource.eval(Ref.of[IO, GlobalWindow](GlobalWindow(Vector.empty, Map.empty)))
      runtime = new CommunityRuntime(ref)
      _ <- (IO.sleep(1.minute) *> runtime.cleanup).foreverM.background
    yield runtime
