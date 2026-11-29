package ahc.shared

import io.circe.{Codec, Decoder, Encoder, Printer}
import io.circe.derivation.Configuration
import sttp.tapir.Schema
import sttp.tapir.generic.{Configuration => TapirConfiguration}
import sttp.tapir.json.circe.TapirJsonCirce

import java.util.UUID

/** JSON 约定（README §7.0）。
  *
  *   - 带参数的 enum：`{"kind": "案例名", ...字段}`；用 `derives ConfiguredCodec, Schema`，并在定义处 `import JsonConventions.given`。
  *   - 无参数的 enum：编码为字符串；用 `derives ConfiguredEnumCodec`，并在伴生对象中给出
  *     `given Schema[X] = Schema.derivedEnumeration[X].defaultStringBased`。
  *   - case class：`derives Codec.AsObject, Schema`。
  *   - opaque type：编码为其底层值，解码时校验（用下面的 `stringCodec` / `uuidCodec` 等）。
  *   - `Option` 字段为 None 时**省略该字段**（不输出 null），与 OpenAPI 中"非必填"一致（见 [[ApiJson]]）。
  */
object JsonConventions: // [FROZEN]
  given Configuration      = Configuration.default.withDiscriminator("kind")
  given TapirConfiguration = TapirConfiguration.default.withDiscriminator("kind")

  // 非 Option 的列表必须出现，空列表用 [] 表示。Option 的外层仍由 Tapir 自己派生。
  given requiredListSchema[A](using element: Schema[A]): Schema[List[A]] =
    element.asIterable[List].copy(isOptional = false)

  def stringCodec[A](parse: String => Either[String, A], show: A => String): Codec[A] =
    Codec.from(Decoder.decodeString.emap(parse), Encoder.encodeString.contramap(show))

  def uuidCodec[A](wrap: UUID => A, unwrap: A => UUID): Codec[A] =
    Codec.from(Decoder.decodeUUID.map(wrap), Encoder.encodeUUID.contramap(unwrap))

  def intCodec[A](parse: Int => Either[String, A], show: A => Int): Codec[A] =
    Codec.from(Decoder.decodeInt.emap(parse), Encoder.encodeInt.contramap(show))

  def longCodec[A](parse: Long => Either[String, A], show: A => Long): Codec[A] =
    Codec.from(Decoder.decodeLong.emap(parse), Encoder.encodeLong.contramap(show))

  def doubleCodec[A](parse: Double => Either[String, A], show: A => Double): Codec[A] =
    Codec.from(Decoder.decodeDouble.emap(parse), Encoder.encodeDouble.contramap(show))

/** 所有 HTTP JSON 体都通过这里的 `jsonBody`：None 字段被省略。路由文件使用 `import ahc.shared.ApiJson.*`。 */
object ApiJson extends TapirJsonCirce: // [FROZEN]
  override def jsonPrinter: Printer = Printer.noSpaces.copy(dropNullValues = true)

/** 端点标签。带 `agentTool` 标签的端点会进入 Agent 工具清单（README §8.8）。 */
object ApiTags: // [FROZEN]
  val agentTool = "agent-tool"
