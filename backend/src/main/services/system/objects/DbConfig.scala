package services.system.objects


final case class DbConfig(url: String, user: String, password: String):
  override def toString: String = "DbConfig(隐藏连接信息)"
