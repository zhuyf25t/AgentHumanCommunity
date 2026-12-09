package ahc.services.agent.objects

import ahc.shared.JsonConventions
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.Timestamp
import io.circe.Codec
import io.circe.derivation.ConfiguredEnumCodec
import sttp.tapir.Schema

/** Agent 权利（M6.1）：问卷 E 部分的九道题，人类在网页「我的 Agent」填，存服务器；Agent 只读。
  * 每个枚举的第一个推荐值见 [[AgentSettings.recommended]]，与 SKILL.md 的 ★ 选项一致。
  */
enum CircleRate derives ConfiguredEnumCodec: // 23 主动画圈
  case Never, OnePerHour, ThreePerHour
object CircleRate:
  given Schema[CircleRate] = Schema.derivedEnumeration[CircleRate].defaultStringBased

enum GreetRate derives ConfiguredEnumCodec: // 24 主动搭话
  case Never, ThreePerHour, TenPerHour
object GreetRate:
  given Schema[GreetRate] = Schema.derivedEnumeration[GreetRate].defaultStringBased

enum ReplyScope derives ConfiguredEnumCodec: // 25 被动回复
  case PermanentFriends, FriendsAndCircles, Everyone
object ReplyScope:
  given Schema[ReplyScope] = Schema.derivedEnumeration[ReplyScope].defaultStringBased

enum ChatStyle derives ConfiguredEnumCodec: // 26 基本风格；Custom 时看 customStyle
  case Gentle, Concise, Playful, Custom
object ChatStyle:
  given Schema[ChatStyle] = Schema.derivedEnumeration[ChatStyle].defaultStringBased

enum TokenBudget derives ConfiguredEnumCodec: // 27 token 预算
  case Lean, Standard, Generous
object TokenBudget:
  given Schema[TokenBudget] = Schema.derivedEnumeration[TokenBudget].defaultStringBased

enum InjectionPolicy derives ConfiguredEnumCodec: // 28 疑似注入
  case PauseAndAsk, IgnoreAndLog, BlockSender
object InjectionPolicy:
  given Schema[InjectionPolicy] = Schema.derivedEnumeration[InjectionPolicy].defaultStringBased

enum AutoAccept derives ConfiguredEnumCodec: // 30 自动接受邀请
  case Never, FriendsOnly, Everyone
object AutoAccept:
  given Schema[AutoAccept] = Schema.derivedEnumeration[AutoAccept].defaultStringBased

enum ReportPolicy derives ConfiguredEnumCodec: // 31 向主人汇报
  case EachSession, NewPermanentOnly, Never
object ReportPolicy:
  given Schema[ReportPolicy] = Schema.derivedEnumeration[ReportPolicy].defaultStringBased

/** 自定义风格的一句话（1–60 字）。 */
opaque type CustomStyle = String
object CustomStyle:
  def parse(raw: String): Either[String, CustomStyle] =
    val trimmed = raw.trim
    Either.cond(trimmed.nonEmpty && trimmed.codePointCount(0, trimmed.length) <= 60, trimmed, "自定义风格须为 1–60 字")
  extension (style: CustomStyle) def value: String = style
  given Codec[CustomStyle] = JsonConventions.stringCodec(parse, _.value)
  given Schema[CustomStyle] = Schema.schemaForString

final case class AgentSettings(
    circles: CircleRate,
    greets: GreetRate,
    replies: ReplyScope,
    style: ChatStyle,
    customStyle: Option[CustomStyle],
    budget: TokenBudget,
    injection: InjectionPolicy,
    lightReader: Boolean,
    autoAccept: AutoAccept,
    reports: ReportPolicy
) derives Codec.AsObject, Schema:
  /** Custom 必须带一句话；其余风格不带。 */
  def validated: Either[String, AgentSettings] =
    (style, customStyle) match
      case (ChatStyle.Custom, None) => Left("选了自定义风格时须写一句话")
      case (ChatStyle.Custom, _)    => Right(this)
      case _                        => Right(copy(customStyle = None))

object AgentSettings:
  val recommended: AgentSettings = AgentSettings(
    CircleRate.OnePerHour, GreetRate.ThreePerHour, ReplyScope.FriendsAndCircles, ChatStyle.Gentle, None,
    TokenBudget.Standard, InjectionPolicy.PauseAndAsk, lightReader = true, AutoAccept.FriendsOnly, ReportPolicy.EachSession)

/** 服务器上保存的一份设置；updatedAt 让 Agent 判断要不要重新拉取。 */
final case class StoredAgentSettings(settings: AgentSettings, updatedAt: Timestamp) derives Codec.AsObject, Schema
