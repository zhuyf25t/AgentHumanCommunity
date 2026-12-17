package services.community.api

import cats.data.EitherT
import cats.effect.IO
import java.util.UUID
import services.community.objects.{GlobalLine, GlobalText, Report, ReportId, ReportTarget}
import services.community.tables.ReportTable
import services.community.utils.{CommunityText, GlobalChatBuffer}
import services.identity.objects.{AccountId, Handle}
import services.identity.tables.AccountTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason, Timestamp}

/** Resolve the target on the server. Both accounts remain locked until the quota and insert commit. */
final case class ReportMessage(reporter: AccountId, target: ReportTarget, reason: String)
    (using runtime: CommunityRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      clean <- EitherT.fromEither[IO](CommunityText.cleanReason(reason))
      accused <- resolveTarget
      _ <- EitherT.cond[IO](accused != reporter, (),
        CommandError.Invalid("target", "Cannot report yourself"))
      locked <- EitherT.liftF(AccountTable.lockAll(connection, Set(reporter, accused)))
      _ <- EitherT.cond[IO](locked.contains(reporter), (), CommandError.Unauthenticated)
      _ <- EitherT.cond[IO](locked.contains(accused), (), CommandError.NotFound("account"))
      now <- EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
      evidence <- capture(connection, accused, now)
      count <- EitherT.liftF(ReportTable.countSince(connection, reporter, now.plusSeconds(-86400L)))
      _ <- EitherT.cond[IO](count < 20, (), CommandError.Conflict(ConflictReason.ReportDailyLimit))
      id <- EitherT.liftF(IO(UUID.randomUUID()).map(ReportId.fromGenerated))
      report = Report(id, Some(reporter), accused, evidence._1, evidence._2, clean, now, None)
      _ <- EitherT.liftF(ReportTable.insert(connection, report))
    yield ()).value

  private def resolveTarget: EitherT[IO, CommandError, AccountId] =
    target match
      case ReportTarget.Player(id) => EitherT.rightT(id)
      case line: ReportTarget.Line =>
        EitherT.liftF(IO.realTimeInstant.map(Timestamp.fromInstant))
          .flatMap(now => lookup(line, now).map(_.from))

  private def lookup(
      line: ReportTarget.Line, now: Timestamp
  ): EitherT[IO, CommandError, GlobalLine] =
    EitherT(runtime.snapshot(now).map(GlobalChatBuffer.lookup(_, line.epoch, line.seq)))

  // A line may expire or leave the window while the transaction waits for the two rows.
  private def capture(
      connection: Connection, accused: AccountId, now: Timestamp
  ): EitherT[IO, CommandError, (Handle, Option[GlobalText])] =
    target match
      case ReportTarget.Player(_) =>
        EitherT.fromOptionF(AccountTable.handle(connection, accused), CommandError.NotFound("account"))
          .map(name => (name, None))
      case line: ReportTarget.Line =>
        lookup(line, now)
          .ensure(CommandError.NotFound("line"))(_.from == accused)
          .map(found => (found.handle, Some(found.text)))
