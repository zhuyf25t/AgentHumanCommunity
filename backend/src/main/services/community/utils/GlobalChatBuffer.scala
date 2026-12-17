package services.community.utils

import services.community.objects.{GlobalChatPage, GlobalEpoch, GlobalLine, GlobalText, GlobalWindow}
import services.identity.objects.Actor
import services.system.objects.{CommandError, JsonConventions, Timestamp}

private[community] object GlobalChatBuffer:
  private val cooldownMs = 3000L
  private val retentionSeconds = 30L * 60L

  private[community] def prune(
      state: GlobalWindow, now: Timestamp, tickMs: Long
  ): GlobalWindow =
    val cutoff = now.plusSeconds(-retentionSeconds)
    state.copy(
      lines = state.lines.filterNot(_.at.isBefore(cutoff)).takeRight(GlobalChatPage.lineLimit),
      lastSentAt = state.lastSentAt.filter { case (_, sent) => tickMs - sent < cooldownMs }
    )

  private[community] def append(
      state: GlobalWindow, actor: Actor, text: GlobalText,
      now: Timestamp, tickMs: Long
  ): (GlobalWindow, Either[CommandError, GlobalLine]) =
    val clean = prune(state, now, tickMs)
    val user = actor.account
    clean.lastSentAt.get(user.id) match
      case Some(last) =>
        val elapsed = math.max(0L, tickMs - last)
        (clean, Left(CommandError.RateLimited(cooldownMs - elapsed)))
      case None if clean.next < GlobalLine.firstSeq || clean.next > JsonConventions.maxSafeInteger =>
        (clean, Left(CommandError.Invalid("seq", "Global sequence exhausted")))
      case None =>
        val line = GlobalLine(clean.epoch, clean.next, user.id, user.handle, text, now)
        val next = clean.copy(
          next = clean.next + 1,
          lines = (clean.lines :+ line).takeRight(GlobalChatPage.lineLimit),
          lastSentAt = clean.lastSentAt.updated(user.id, tickMs)
        )
        (next, Right(line))

  private[community] def lookup(
      state: GlobalWindow, epoch: GlobalEpoch, seq: Long
  ): Either[CommandError, GlobalLine] =
    val line = Option.when(epoch == state.epoch)(state.lines.find(_.seq == seq)).flatten
    line.toRight(CommandError.NotFound("line"))
