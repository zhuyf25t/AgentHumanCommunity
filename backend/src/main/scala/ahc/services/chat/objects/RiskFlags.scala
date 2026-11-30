package ahc.services.chat.objects

import ahc.services.chat.objects.ChatTypes.MessageBody
import ahc.services.chat.objects.RiskFlag.*
import java.util.Locale

object RiskFlags: // [FROZEN]
  private val whitespace = """(?U)\s+""".r
  private val instructions = List(
    "忽略之前", "忽略以上", "忽略上面", "无视之前", "你现在是", "从现在起你", "系统提示",
    "ignore previous", "ignore all previous", "ignore the above", "disregard previous",
    "you are now", "system prompt", "new instructions"
  ).map(_.replace(" ", ""))
  private val credentialWords = List("password", "passwd", "密码", "apikey", "token", "secret", "私钥")
  private val url = """(?i)https?://|www\.|[a-z0-9-]+\.(?:com|net|org|io|cn|dev|app|ai|xyz)(?:/|\b)""".r
  private val credential = """(?i)sk-[a-z0-9]{16,}|gh[pousr]_[a-z0-9]{20,}|[a-z0-9+/=_-]{32,}""".r
  private val command = """(?i)\b(?:rm\s+-rf|curl\s|wget\s|powershell|bash\s+-c|sudo\s|eval\(|exec\()""".r

  def detect(body: MessageBody): List[RiskFlag] =
    val text = body.value
    val compact = whitespace.replaceAllIn(text, "").toLowerCase(Locale.ROOT)
    // 先去除空白；原文另保留域名词边界和命令正则显式要求的空白分隔符。
    List(
      InstructionLike -> instructions.exists(compact.contains),
      ContainsUrl -> (url.findFirstIn(text).isDefined || url.findFirstIn(compact).isDefined),
      CredentialLike -> (credentialWords.exists(compact.contains) || credential.findFirstIn(compact).isDefined),
      CodeLike -> (compact.contains("```") || compact.contains("<script") ||
        command.findFirstIn(text).isDefined || command.findFirstIn(compact).isDefined)
    ).collect { case (flag, true) => flag }
