package services.realtime.objects


opaque type TabRevision = Long

object TabRevision:
  private[realtime] val initial: TabRevision = 0L
  private[realtime] val max: TabRevision = Long.MaxValue
  private[realtime] def next(current: TabRevision): Option[TabRevision] =
    Option.when(current < max)(current + 1L)
