package ahc.services.agent.api

import ahc.services.agent.objects.*
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.realtime.api.EventBus
import ahc.services.realtime.objects.Event
import ahc.services.world.objects.ShortRef
import ahc.shared.{CommandError, KeyedLocks}
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import cats.effect.{IO, Ref}
import cats.syntax.all.*
import java.util.UUID

private[agent] object OwnerAsks:
  type Reply = Either[CommandError, AgentView]
  final case class Receipt(action: AgentAction.Ask, reply: Reply, until: Timestamp)
  final case class Inbox(pending: Vector[OwnerAsk] = Vector.empty, receipts: Map[IdempotencyKey, Receipt] = Map.empty)

  private def validText(value: String, limit: Int): Boolean =
    !value.isBlank && value.codePointCount(0, value.length) <= limit

  def validate(action: AgentAction.Ask): Either[CommandError, Unit] =
    if !validText(action.question, 140) then Left(CommandError.Invalid("question", "请填写 1–140 字的问题"))
    else if action.options.size < 2 || action.options.size > 4 || !action.options.forall(validText(_, 20)) ||
        action.options.map(_.strip).distinct.size != action.options.size then
      Left(CommandError.Invalid("options", "请提供 2–4 个互不相同的选项，每个 1–20 字"))
    else Right(())

private[agent] final class OwnerAsks(state: Ref[IO, Map[AccountId, OwnerAsks.Inbox]], locks: KeyedLocks[AccountId],
    clock: IO[Timestamp], bus: EventBus, answered: (AccountId, ShortRef, Int, Timestamp) => IO[Unit]):
  import OwnerAsks.*

  private def store(id: AccountId, inbox: Inbox): IO[Unit] =
    state.update(_.updatedWith(id)(_ => Option.unless(inbox.pending.isEmpty && inbox.receipts.isEmpty)(inbox)))

  private def close(id: AccountId, ask: OwnerAsk, choice: Int, now: Timestamp): IO[Unit] =
    answered(id, ShortRef.from(ask.id.value), choice, now) *> bus.publish(Set(id), Event.AskClosed(ask.id))

  private def withInbox[A](id: AccountId)(run: (Inbox, Timestamp) => IO[A]): IO[A] =
    locks.withKey(id)(IO.uncancelable { _ => for
      now <- clock
      all <- state.get
      current = all.getOrElse(id, Inbox())
      (expired, live) = current.pending.partition(a => !now.isBefore(a.expiresAt))
      inbox = Inbox(live, current.receipts.filter((_, r) => now.isBefore(r.until)))
      _ <- store(id, inbox).whenA(inbox != current)
      _ <- expired.traverse_(close(id, _, -1, now))
      result <- run(inbox, now)
    yield result })

  def pending(id: AccountId): IO[List[OwnerAsk]] = withInbox(id)((inbox, _) => IO.pure(inbox.pending.sortBy(_.askedAt).toList))

  def post(id: AccountId, action: AgentAction.Ask, key: Option[IdempotencyKey], view: IO[Reply]): IO[Reply] =
    withInbox(id) { (inbox, now) =>
      key.flatMap(inbox.receipts.get) match
        case Some(r) if r.action == action => IO.pure(r.reply)
        case Some(_) => IO.pure(Left(CommandError.Conflict("idempotencyKey")))
        case None =>
          val askId = AskId(key.fold(UUID.randomUUID())(_.value))
          val ask = OwnerAsk(askId, action.question, action.options, now, now.plusSeconds(1800))
          val ref = ShortRef.from(askId.value)
          val allowed = validate(action)
            .flatMap(_ => Either.cond(inbox.pending.size < 5, (), CommandError.Conflict("too many asks")))
            .flatMap(_ => Either.cond(!inbox.pending.exists(a => ShortRef.from(a.id.value) == ref) &&
              !inbox.receipts.keys.exists(k => ShortRef.from(k.value) == ref), (), CommandError.Conflict("ask ref collision")))
          val result = allowed.fold(error => IO.pure(Left(error): Reply), _ => view)
          result.flatTap { reply =>
            val receipts = key.fold(inbox.receipts)(k => inbox.receipts.updated(k, Receipt(action, reply, now.plusSeconds(86400))))
            val pending = if reply.isRight then inbox.pending :+ ask else inbox.pending
            store(id, Inbox(pending, receipts)) *> bus.publish(Set(id), Event.AskPosted(ask)).whenA(reply.isRight)
          }
    }

  def answer(id: AccountId, request: AskAnswerRequest): IO[Either[CommandError, Unit]] = withInbox(id) { (inbox, now) =>
    inbox.pending.find(_.id == request.ask) match
      case None => IO.pure(Left(CommandError.Conflict("ask closed")))
      case Some(ask) if !ask.options.indices.contains(request.choice) =>
        IO.pure(Left(CommandError.Invalid("choice", "选项下标越界")))
      case Some(ask) =>
        (store(id, inbox.copy(pending = inbox.pending.filterNot(_.id == ask.id))) *>
          close(id, ask, request.choice, now)).as(Right(()))
  }

  def sweep: IO[Unit] = (clock, state.get).tupled.flatMap { (now, all) =>
    all.iterator.collect { case (id, box) if box.pending.exists(a => !now.isBefore(a.expiresAt)) ||
      box.receipts.values.exists(r => !now.isBefore(r.until)) => id }.toList.traverse_(id => withInbox(id)((_, _) => IO.unit))
  }
