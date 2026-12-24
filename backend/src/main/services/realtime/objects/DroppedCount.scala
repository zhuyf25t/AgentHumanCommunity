package services.realtime.objects

final case class DroppedCount private (value: Long):
  require(value >= 0L, "Invalid DroppedCount")
  override def toString: String = value.toString

object DroppedCount:
  val zero: DroppedCount = DroppedCount(0L)
  val max: DroppedCount = DroppedCount(Long.MaxValue)
  given Ordering[DroppedCount] = Ordering.by(_.value)

  private[realtime] def increment(n: DroppedCount): DroppedCount =
    if n == max then max else DroppedCount(n.value + 1L)
