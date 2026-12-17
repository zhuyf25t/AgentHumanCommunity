package services.realtime.objects


opaque type DroppedCount = Long

object DroppedCount:
  val zero: DroppedCount = 0L
  val max: DroppedCount = Long.MaxValue
  given Ordering[DroppedCount] = Ordering.Long

  private[realtime] def increment(n: DroppedCount): DroppedCount =
    if n == max then max else n + 1L
