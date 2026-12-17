package services.realtime.objects


final case class BusDelivery(
  dropped: DroppedCount,
  item: BusItem
)
