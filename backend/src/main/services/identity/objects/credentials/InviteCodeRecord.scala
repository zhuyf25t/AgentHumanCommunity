package services.identity.objects

import services.system.objects.Timestamp

/** Local administration projection. It never crosses the HTTP boundary. */
final case class InviteCodeRecord(
  code: InviteCode,
  used: Int,
  uses: Int,
  expiresAt: Option[Timestamp],
  note: String
):
  override def toString: String = "InviteCodeRecord([已隐藏])"
