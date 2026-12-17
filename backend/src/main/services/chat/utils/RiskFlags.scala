package services.chat.utils

import java.util.Locale
import services.chat.objects.{MessageBody, RiskFlag}

private[chat] object RiskFlags:
  private val spaces = """(?U)\s+""".r
  private val instructions = List(
    "忽略之前", "忽略以上", "忽略上面", "无视之前", "你现在是", "从现在起你", "系统提示",
    "ignore previous", "ignore all previous", "ignore the above", "disregard previous",
    "you are now", "system prompt", "new instructions"
  ).map(_.replace(" ", ""))
  private val credentials = List("password", "passwd", "密码", "apikey", "token", "secret", "私钥")
  private val link = """(?i)https?://|www\.|[a-z0-9-]+\.(?:com|net|org|io|cn|dev|app|ai|xyz)(?:/|\b)""".r
  private val secret = """(?i)sk-[a-z0-9]{16,}|gh[pousr]_[a-z0-9]{20,}|[a-z0-9+/=_-]{32,}""".r
  private val command = """(?i)\b(?:rm\s+-rf|curl\s|wget\s|powershell|bash\s+-c|sudo\s|eval\(|exec\()""".r

  private[chat] def detect(body: MessageBody): List[RiskFlag] =
    val text = body.value
    val compact = spaces.replaceAllIn(text, "").toLowerCase(Locale.ROOT)
    RiskFlag.values.toList.filter {
      case RiskFlag.InstructionLike => instructions.exists(compact.contains)
      case RiskFlag.ContainsUrl     => link.findFirstIn(text).isDefined
      case RiskFlag.CredentialLike  =>
        // Check each segment separately so ordinary words never form a long credential.
        credentials.exists(compact.contains) ||
          spaces.split(text).exists(part => secret.findFirstIn(part).isDefined)
      case RiskFlag.CodeLike        =>
        compact.contains("```") || compact.contains("<script") || command.findFirstIn(text).isDefined
    }
