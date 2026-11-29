package ahc.services.identity.objects

import ahc.shared.JsonConventions
import io.circe.Codec
import sttp.tapir.{CodecFormat, Schema}

import java.util.UUID

/** identity 模块的 opaque 类型（README §7.2）。使用处：`import ahc.services.identity.objects.IdentityTypes.*`。 */
object IdentityTypes: // [FROZEN]

  /** 玩家唯一身份。一个账号只有一个角色，所以没有 AvatarId。 */
  opaque type AccountId = UUID
  object AccountId:
    def apply(value: UUID): AccountId = value
    extension (id: AccountId) def value: UUID = id
    given Codec[AccountId]  = JsonConventions.uuidCodec(apply, _.value)
    given Schema[AccountId] = Schema.schemaForUUID
    given sttp.tapir.Codec[String, AccountId, CodecFormat.TextPlain] = sttp.tapir.Codec.uuid

  /** 登录邮箱：规范化为小写。只用于登录，从不出现在公开接口中。 */
  opaque type Email = String
  object Email:
    private val pattern = "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$".r
    def parse(raw: String): Either[String, Email] =
      val normalized = raw.trim.toLowerCase
      Either.cond(normalized.length <= 254 && pattern.matches(normalized), normalized, "邮箱格式不正确")
    extension (email: Email) def value: String = email
    given Codec[Email]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[Email] = Schema.schemaForString

  /** 公开唯一昵称，用于 @ 与用户列表。 */
  opaque type Handle = String
  object Handle:
    private val pattern = "^[a-z0-9_]{3,20}$".r
    def parse(raw: String): Either[String, Handle] =
      Either.cond(pattern.matches(raw), raw, "handle 须为 3–20 位小写字母、数字或下划线")
    extension (handle: Handle) def value: String = handle
    given Codec[Handle]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[Handle] = Schema.schemaForString
    given sttp.tapir.Codec[String, Handle, CodecFormat.TextPlain] =
      sttp.tapir.Codec.string.mapDecode(raw => sttp.tapir.DecodeResult.fromEitherString(raw, parse(raw)))(_.value)

  /** 明文密码：只存在于注册/登录请求中，永不落库、永不出现在响应里（因此只有解码器方向有意义）。 */
  opaque type Password = String
  object Password:
    def parse(raw: String): Either[String, Password] =
      Either.cond(raw.length >= 8 && raw.length <= 128, raw, "密码长度须为 8–128")
    extension (password: Password) def reveal: String = password
    given Codec[Password]  = JsonConventions.stringCodec(parse, _ => "")
    given Schema[Password] = Schema.schemaForString.format("password")

  /** 浏览器会话凭证（HttpOnly Cookie）。持有它发出的请求，`Actor.via = Human`。 */
  opaque type SessionToken = String
  object SessionToken:
    def apply(value: String): SessionToken = value
    extension (token: SessionToken) def value: String = token
    given sttp.tapir.Codec[String, SessionToken, CodecFormat.TextPlain] = sttp.tapir.Codec.string

  /** Agent 凭证（Bearer）。持有它发出的请求，`Actor.via = Agent`。 */
  opaque type AgentToken = String
  object AgentToken:
    def apply(value: String): AgentToken = value
    extension (token: AgentToken) def value: String = token
    given Codec[AgentToken]  = JsonConventions.stringCodec(raw => Right(raw), _.value)
    given Schema[AgentToken] = Schema.schemaForString
    given sttp.tapir.Codec[String, AgentToken, CodecFormat.TextPlain] = sttp.tapir.Codec.string

  /** 一次性配对码（8 位，10 分钟有效），用于换取 AgentToken。 */
  opaque type PairingCode = String
  object PairingCode:
    private val pattern = "^[A-Z2-9]{8}$".r
    def parse(raw: String): Either[String, PairingCode] =
      val normalized = raw.trim.toUpperCase
      Either.cond(pattern.matches(normalized), normalized, "配对码须为 8 位")
    extension (code: PairingCode) def value: String = code
    given Codec[PairingCode]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[PairingCode] = Schema.schemaForString
