package services.realtime.objects


final case class Tab(
  id: ConnectionId,
  page: PageKind,
  role: TabRole,
  revision: TabRevision
)
