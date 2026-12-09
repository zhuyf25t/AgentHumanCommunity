package ahc.services.identity.objects

import ahc.services.identity.objects.IdentityTypes.*
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.Timestamp
import io.circe.Codec
import sttp.tapir.Schema

final case class RegisterRequest(email: Email, password: Password, handle: Handle, invite: Option[String] = None) derives Codec.AsObject, Schema: // [FROZEN] M6.3 加 invite（开了邀请码注册时必填）
  override def toString: String = "RegisterRequest(<redacted>)"

final case class LoginRequest(email: Email, password: Password) derives Codec.AsObject, Schema: // [FROZEN]
  override def toString: String = "LoginRequest(<redacted>)"

final case class PairingCodeIssued(code: PairingCode, expiresAt: Timestamp) derives Codec.AsObject, Schema: // [FROZEN]
  override def toString: String = "PairingCodeIssued(<redacted>)"

final case class PairRequest(code: PairingCode) derives Codec.AsObject, Schema: // [FROZEN]
  override def toString: String = "PairRequest(<redacted>)"

final case class AgentCredential(token: AgentToken) derives Codec.AsObject, Schema: // [FROZEN]
  override def toString: String = "AgentCredential(<redacted>)"

final case class AgentLink(paired: Boolean, pairedAt: Option[Timestamp]) derives Codec.AsObject, Schema // [FROZEN]
