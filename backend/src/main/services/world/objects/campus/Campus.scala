package services.world.objects


final case class Campus(
  zones: List[Zone],
  scenes: Map[SceneId, LoadedMap]
)
