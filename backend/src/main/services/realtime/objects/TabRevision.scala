package services.realtime.objects

final case class TabRevision private (value: Long):
  require(value >= 0L, "Invalid TabRevision")
  override def toString: String = value.toString

object TabRevision:
  private[realtime] val initial: TabRevision = TabRevision(0L)
  private[realtime] val max: TabRevision = TabRevision(Long.MaxValue)
  private[realtime] def next(current: TabRevision): Option[TabRevision] =
    Option.when(current.value < max.value)(TabRevision(current.value + 1L))
