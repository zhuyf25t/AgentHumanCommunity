package services.agent.utils

import cats.effect.IO
import cats.syntax.all.*
import java.util.UUID
import services.agent.objects.*
import services.identity.objects.AccountId
import services.realtime.api.{PublishRealtimeMessage, RealtimeRuntime}
import services.realtime.objects.BusItem
import services.system.api.Transactions
import services.system.objects.{CommandError, ConflictReason, IdempotencyKey, Timestamp}

private[agent] object OwnerQuestions:
  private[agent] def validate(action: AgentAction.Ask): Either[CommandError, Unit] =
    AgentAction.checkAsk(action)

  private[agent] def replay(
    inbox: AgentInbox, action: AgentAction.Ask,
    key: Option[IdempotencyKey], at: Timestamp
  ): Option[Either[CommandError, Unit]] =
    key.flatMap(inbox.receipts.get).filter(r => at.isBefore(r.until)).map { r =>
      if r.action == action then r.result
      else Left(CommandError.Conflict(ConflictReason.IdempotencyKey))
    }

  private[agent] def close(
    box: AgentMailbox, ask: OwnerAsk, outcome: AskOutcome, at: Timestamp
  ): AgentMailbox =
    val pending = box.inbox.pending.filterNot(_.id == ask.id)
    if pending.size == box.inbox.pending.size then box
    else box.copy(
      inbox = box.inbox.copy(pending = pending),
      buffer = AgentBuffer.append(box.buffer, AgentEvent.Answered(ask.id, outcome), at))

  private[agent] def expire(
    box: AgentMailbox, at: Timestamp
  ): (AgentMailbox, List[AskId]) =
    val expired = box.inbox.pending.filterNot(q => at.isBefore(q.expiresAt))
    val keep = box.inbox.receipts.filter((_, receipt) => at.isBefore(receipt.until))
    val start = box.copy(inbox = box.inbox.copy(receipts = keep))
    (expired.foldLeft(start)((b, q) => close(b, q, AskOutcome.Expired, at)), expired.map(_.id).toList)

  /** 锁内先清理到期项，与同次修改一起提交，再按顺序入队。没有数据库操作。 */
  private[agent] def change[A](account: AccountId, clock: IO[Timestamp])(
    f: (AgentMailbox, Timestamp) => (AgentMailbox, A, Option[BusItem])
  )(using runtime: AgentRuntime, realtime: RealtimeRuntime, tx: Transactions): IO[A] =
    runtime.questionLocks.hold(account).use { _ =>
      IO.uncancelable { _ =>
        for
          box <- runtime.mailbox(account)
          now <- clock
          changed <- box.modify { current =>
            val (active, expired) = expire(current, now)
            val (next, value, notice) = f(active, now)
            val closed = expired.map(BusItem.AskClosed(account, _))
            (next, (value, closed ++ notice.toList))
          }
          _ <- changed._2.traverse_(item =>
            tx.live(PublishRealtimeMessage(item)).flatMap {
              case Right(()) => IO.unit
              case Left(_) => IO.raiseError(new IllegalStateException("Owner notice rejected"))
            })
        yield changed._1
      }
    }

  private val now: IO[Timestamp] = IO.realTimeInstant.map(Timestamp.fromInstant)

  private[agent] def post(
    account: AccountId, action: AgentAction.Ask, key: Option[IdempotencyKey],
    result: Either[CommandError, Unit]
  )(using runtime: AgentRuntime, realtime: RealtimeRuntime,
    tx: Transactions): IO[Either[CommandError, Unit]] =
    val allocate = key match
      case None => IO(AskId.fromGenerated(UUID.randomUUID()))
      case Some(k) => IO.fromEither(AskId.fromRetryKey(k).left.map(new IllegalStateException(_)))
    allocate.flatMap { id =>
      change[Either[CommandError, Unit]](account, now) { (box, at) =>
        val inbox = box.inbox
        replay(inbox, action, key, at) match
          case Some(stored) => (box, stored, None)
          case None =>
            val proposed = OwnerAsk(id, action.question.trim, action.options.map(_.trim),
              at, at.plusSeconds(1800L))
            val checked = for
              _ <- result
              _ <- validate(action)
              _ <- Either.cond(!inbox.pending.exists(_.id == id), (),
                CommandError.Conflict(ConflictReason.IdempotencyKey))
              _ <- Either.cond(inbox.pending.size < OwnerAsk.pendingLimit, (),
                CommandError.Conflict(ConflictReason.NotEligible))
              _ <- OwnerAsk.checked(proposed).left.map(msg => CommandError.Invalid("question", msg))
            yield ()
            val receipts = key.fold(inbox.receipts)(k =>
              inbox.receipts.updated(k, AskReceipt(action, checked, at.plusSeconds(86400L))))
            val pending = if checked.isRight then inbox.pending :+ proposed else inbox.pending
            (box.copy(inbox = AgentInbox(pending, receipts)), checked,
              Option.when(checked.isRight)(BusItem.AskPosted(account, proposed)))
      }
    }

  private[agent] def pending(account: AccountId)(
    using runtime: AgentRuntime, realtime: RealtimeRuntime, tx: Transactions
  ): IO[List[OwnerAsk]] =
    change(account, now)((box, _) => (box, box.inbox.pending.toList.sortBy(_.askedAt), None))

  private[agent] def answer(account: AccountId, id: AskId, choice: ChoiceIndex)(
    using runtime: AgentRuntime, realtime: RealtimeRuntime, tx: Transactions
  ): IO[Either[CommandError, Unit]] =
    change[Either[CommandError, Unit]](account, now) { (box, at) =>
      box.inbox.pending.find(_.id == id) match
        case None => (box, Left(CommandError.Conflict(ConflictReason.AskClosed)), None)
        case Some(q) if !ChoiceIndex.fits(choice, q) =>
          (box, Left(CommandError.Invalid("choice", "out of range")), None)
        case Some(q) =>
          (close(box, q, AskOutcome.Selected(choice), at), Right(()),
            Some(BusItem.AskClosed(account, id)))
    }

  private[agent] def sweep(account: AccountId, at: Timestamp)(
    using runtime: AgentRuntime, realtime: RealtimeRuntime, tx: Transactions
  ): IO[Unit] =
    change(account, IO.pure(at))((box, _) => (box, (), None))
