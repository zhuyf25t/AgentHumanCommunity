package services.system

import cats.effect.{ExitCode, IO, IOApp}
import java.util.concurrent.atomic.AtomicInteger

/**
 * Cats Effect 3.5.7 only forwards a returned ExitCode to the OS when the
 * launcher thread has id 1. Some JDKs assign a different id. Keep its IOApp
 * runtime and shutdown hook, and forward a nonzero result if main returned.
 * The code is recorded only after all resource finalizers have completed.
 */
private[system] trait ProcessApp:
  def run(args: List[String]): IO[ExitCode]

  final def main(argv: Array[String]): Unit =
    val result = new AtomicInteger(ExitCode.Success.code)
    val app = new IOApp:
      override def run(args: List[String]): IO[ExitCode] =
        ProcessApp.this.run(args).flatTap(code => IO(result.set(code.code)))
    app.main(argv)
    val code = result.get()
    if code != ExitCode.Success.code then sys.exit(code)

private[system] object ProcessApp:
  trait Simple extends ProcessApp:
    def run: IO[Unit]
    final override def run(args: List[String]): IO[ExitCode] = run.as(ExitCode.Success)
