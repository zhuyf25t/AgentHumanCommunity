package services.system.api

import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.kernel.Poll
import cats.effect.std.Mutex
import cats.syntax.all.*
import doobie.ConnectionIO
import doobie.free.KleisliInterpreter
import doobie.util.log.LogHandler
import java.sql.{Connection as JdbcConnection}
import java.util.concurrent.CancellationException
import javax.sql.DataSource
import org.slf4j.LoggerFactory
import org.typelevel.vault.Vault
import services.system.objects.{CommandError, LocalKey}

trait Transactions:
  def run[A](message: APIMessage[Either[CommandError, A]]): IO[Either[CommandError, A]]
  def live[A](message: APIMessage[Either[CommandError, A]] & LiveCapable): IO[Either[CommandError, A]]

object Transactions:
  private val logger = LoggerFactory.getLogger(getClass)
  private val interpreter = KleisliInterpreter[IO](LogHandler.noop[IO])

  def resource(pool: DataSource): Resource[IO, Transactions] =
    Resource.pure(new Executor(pool))

  // Never surface a callback or cleanup failure as a retryable transaction error.
  // Driver messages and application exceptions may include private arguments.
  private def guarded(phase: String)(task: IO[Unit]): IO[Unit] =
    task.handleErrorWith(error => IO.delay {
      logger.error(s"$phase failed (${error.getClass.getName})")
    })

  private final case class Pending(
      locals: Vault = Vault.empty,
      release: List[IO[Unit]] = Nil,
      checks: Vector[IO[Either[CommandError, Unit]]] = Vector.empty,
      callbacks: Vector[IO[Unit]] = Vector.empty,
      dbFailed: Boolean = false
  ):
    def check: IO[Either[CommandError, Unit]] =
      if dbFailed then IO.raiseError(new IllegalStateException("Cannot commit after a failed SQL operation"))
      else checks.foldLeft(IO.pure[Either[CommandError, Unit]](Right(()))) { (prior, next) =>
        prior.flatMap {
          case Left(e) => IO.pure(Left(e))
          case Right(_) => next
        }
      }

    def publish: IO[Unit] = callbacks.traverse_(guarded("Post-commit callback"))
    def releaseAll: IO[Unit] = release.traverse_(guarded("Scope release"))

  private final class Scope(
      jdbc: Option[JdbcConnection],
      serial: Mutex[IO],
      state: Ref[IO, Option[Pending]]
  ) extends Connection:
    private def closed = new IllegalStateException("Connection scope is no longer active")

    private def modify[A](f: Pending => (Pending, A)): IO[A] =
      state.modify {
        case None => (None, Left(closed))
        case Some(current) =>
          val (updated, value) = f(current)
          (Some(updated), Right(value))
      }.flatMap(IO.fromEither)

    private def update(f: Pending => Pending): IO[Unit] =
      modify(current => (f(current), ()))

    override def run[A](program: ConnectionIO[A]): IO[A] =
      jdbc match
        case None => IO.raiseError(new IllegalStateException("SQL is disabled in a live scope"))
        case Some(db) =>
          serial.lock.surround {
            state.get.flatMap {
              case None => IO.raiseError(closed)
              case Some(_) =>
                program.foldMap(interpreter.ConnectionInterpreter).run(db)
                  .onError(_ => update(_.copy(dbFailed = true)))
            }
          }

    // Allocation is cancelable. Once ownership transfers, register the finalizer
    // before unmasking cancellation, including when the caller is using once.
    private def allocate[A](resource: Resource[IO, A], poll: Poll[IO]): IO[A] =
      poll(resource.allocated).flatMap { (value, release) =>
        update(s => s.copy(release = release :: s.release))
          .onError(_ => release).as(value)
      }

    override def hold[A](resource: Resource[IO, A]): IO[A] =
      IO.uncancelable { poll =>
        state.get.flatMap {
          case None => IO.raiseError(closed)
          case Some(_) => allocate(resource, poll)
        }
      }

    override def once[A](key: LocalKey[A], acquire: Resource[IO, A]): IO[A] =
      IO.uncancelable { poll =>
        Deferred[IO, Either[Throwable, A]].flatMap { owner =>
          modify { current =>
            current.locals.lookup(key.token) match
              case Some(slot) => (current, Some(slot))
              case None => (current.copy(locals = current.locals.insert(key.token, owner)), None)
          }.flatMap {
            case Some(slot) => poll(slot.get).flatMap(IO.fromEither)
            case None =>
              def fail(error: Throwable): IO[Unit] =
                state.update(_.map(s => s.copy(locals = s.locals.delete(key.token)))) *>
                  owner.complete(Left(error)).void

              allocate(acquire, poll)
                .onCancel(fail(new CancellationException("Shared acquisition canceled")))
                .onError(fail)
                .flatTap(value => owner.complete(Right(value)))
          }
        }
      }

    override def beforeCommit(check: IO[Either[CommandError, Unit]]): IO[Unit] =
      update(s => s.copy(checks = s.checks :+ check))

    override def afterCommit(effect: IO[Unit]): IO[Unit] =
      update(s => s.copy(callbacks = s.callbacks :+ effect))

    // Seal the scope before checks and callbacks. No trailing SQL can race commit.
    def seal: IO[Pending] =
      serial.lock.surround(state.getAndSet(None)).flatMap(s => IO.fromOption(s)(closed))

    def close: IO[Unit] =
      jdbc.traverse_(db => guarded("Database close")(IO.blocking(db.close())))

    def abort: IO[Unit] =
      jdbc.traverse_(db => IO.blocking(db.rollback())).guarantee(close)

    def commit: IO[Unit] =
      jdbc.traverse_(db => IO.blocking(db.commit()))
        .onError(_ => jdbc.traverse_(db => guarded("Rollback after failed commit")(IO.blocking(db.rollback()))))
        .guarantee(close)

    def cancel: IO[Unit] = seal.flatMap(end => abort.guarantee(end.releaseAll))

  private final class Executor(pool: DataSource) extends Transactions:
    private def open(database: Boolean): IO[Scope] =
      for
        serial <- Mutex[IO]
        state <- Ref.of[IO, Option[Pending]](Some(Pending()))
        jdbc <- if !database then IO.pure(Option.empty[JdbcConnection])
          else IO.blocking(pool.getConnection).flatMap { db =>
            IO.blocking {
              db.setTransactionIsolation(JdbcConnection.TRANSACTION_READ_COMMITTED)
              db.setAutoCommit(false)
              Option(db)
            }.onError(_ => IO.blocking(db.close()))
          }
      yield new Scope(jdbc, serial, state)

    private def execute[A](
        message: APIMessage[Either[CommandError, A]],
        database: Boolean,
        remaining: Int
    ): IO[Either[CommandError, A]] =
      // Only an explicit retry request from the plan, followed by a successful
      // rollback, may start another attempt. A commit exception always escapes.
      IO.uncancelable { poll =>
        open(database).flatMap { scope =>
          poll(IO.defer(message.plan(scope))).onCancel(scope.cancel).attempt.flatMap { result =>
            scope.seal.flatMap { end =>
              val finish: IO[Either[RetryTransaction, Either[CommandError, A]]] = result match
                case Left(retry: RetryTransaction) if database && remaining > 1 =>
                  scope.abort.as(Left(retry))
                case Left(error) => scope.abort *> IO.raiseError(error)
                case Right(Left(reason)) => scope.abort.as(Right(Left(reason)))
                case Right(Right(value)) =>
                  end.check.onError(_ => scope.abort).flatMap {
                    case Left(reason) => scope.abort.as(Right(Left(reason)))
                    case Right(_) => (scope.commit *> end.publish).as(Right(Right(value)))
                  }
              finish.guarantee(end.releaseAll)
            }
          }
        }
      }.flatMap {
        case Left(_) => execute(message, database, remaining - 1)
        case Right(result) => IO.pure(result)
      }

    override def run[A](message: APIMessage[Either[CommandError, A]]): IO[Either[CommandError, A]] =
      execute(message, database = true, remaining = 3)

    override def live[A](message: APIMessage[Either[CommandError, A]] & LiveCapable): IO[Either[CommandError, A]] =
      execute(message, database = false, remaining = 1)
