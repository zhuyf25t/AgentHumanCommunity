package ahc.services.identity.objects

import ahc.services.identity.objects.IdentityTypes.*
import ahc.shared.JsonConventions.given
import io.circe.Codec
import sttp.tapir.Schema

final case class RegisterRequest(email: Email, password: Password, handle: Handle) derives Codec.AsObject, Schema: // [FROZEN]
  override def toString: String = "RegisterRequest(<redacted>)"

final case class LoginRequest(email: Email, password: Password) derives Codec.AsObject, Schema: // [FROZEN]
  override def toString: String = "LoginRequest(<redacted>)"
