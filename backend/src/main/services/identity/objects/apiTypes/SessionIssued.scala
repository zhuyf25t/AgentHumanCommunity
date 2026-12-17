package services.identity.objects


final case class SessionIssued(session: SessionToken, actor: Actor):
  override def toString: String = "SessionIssued([已隐藏])"
