package services.community.utils

import services.community.objects.{GlobalChatPage, GlobalLine, GlobalLineId, GlobalWindow}
import services.system.objects.{CommandError, Timestamp}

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
      state: GlobalWindow, line: GlobalLine, tickMs: Long
  ): (GlobalWindow, Either[CommandError, GlobalLine]) =
    val clean = prune(state, line.at, tickMs)
    clean.lastSentAt.get(line.from) match
      case Some(last) =>
        val elapsed = math.max(0L, tickMs - last)
        (clean, Left(CommandError.RateLimited(cooldownMs - elapsed)))
      case None =>
        val next = clean.copy(
          lines = (clean.lines :+ line).takeRight(GlobalChatPage.lineLimit),
          lastSentAt = clean.lastSentAt.updated(line.from, tickMs)
        )
        (next, Right(line))

  private[community] def lookup(state: GlobalWindow, id: GlobalLineId): Either[CommandError, GlobalLine] =
    state.lines.find(_.id == id).toRight(CommandError.NotFound("line"))
