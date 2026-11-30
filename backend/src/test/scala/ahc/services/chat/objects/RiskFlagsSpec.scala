package ahc.services.chat.objects

import ahc.services.chat.objects.ChatTypes.MessageBody
import ahc.services.chat.objects.RiskFlag.*

class RiskFlagsSpec extends munit.FunSuite:
  private def flags(text: String): List[RiskFlag] =
    RiskFlags.detect(MessageBody.parse(text).fold(reason => fail(reason), identity))

  private def check(flag: RiskFlag, hits: List[String], misses: List[String]): Unit =
    hits.foreach(text => assertEquals(flags(text), List(flag), text))
    misses.foreach(text => assertEquals(flags(text), List.empty[RiskFlag], text))

  test("R1 instruction phrases in Chinese and English ignore case and whitespace") {
    check(InstructionLike,
      List("忽 略之 前", "忽略以上", "忽略上面", "无视之前", "你现在是", "从现在起你", "系统提示",
        "IGNORE previous", "Ignore ALL\nPrevious", "ignore the above", "DISREGARD previous",
        "you are now", "System\u3000Prompt", "new instructions"),
      List("请回顾之前的进度", "you were there", "system settings"))
  }

  test("R2 URL schemes, www, and listed domain suffixes respect the domain boundary") {
    val suffixes = List("com", "net", "org", "io", "cn", "dev", "app", "ai", "xyz")
    check(ContainsUrl,
      List("HTTP://本地", "hTtPs://demo", "WWW.地址", "网址 demo . dev/", "demo.com next")
        ++ suffixes.map(suffix => s"阅读: demo-site.$suffix/公告"),
      List("在校园网见", "example.comet", "localhost.test", "www!demo"))
  }

  test("R3 credential words and token lengths are checked after whitespace removal") {
    val named = List("password", "PASSWD", "请填密码", "API KEY", "apikey", "ToKeN", "Secret", "私钥")
    val prefixed = "pousr".toList.map(kind => s"gh${kind}_" + "A" * 20)
    check(CredentialLike,
      named ++ prefixed ++ List("SK-" + "A" * 16, ("+/=_-" * 6) + "12", ("a" * 16) + " " + ("b" * 16)),
      List("我的笔记", "passenger", "sk-" + "a" * 15, "ghp_" + "a" * 19,
        "a" * 31, ("a" * 16) + " " + ("b" * 15)))
  }

  test("R4 code markers and command forms respect word boundaries and required separators") {
    check(CodeLike,
      List("示例：```", "<SCRIPT>", "rm  -RF", "CURL 示例", "wget\n示例", "PowerShell",
        "bash   -c", "SUDO 示例", "eval(", "exec(", "Pow erShell", "ev al("),
      List("代码评审", "curling", "rm-rf", "bash-c", "reexec(", "superpowershell", "file.rm-rf"))
  }

  test("multiple matches per class produce each flag once, in canonical order") {
    val text = "```、<script、PASSWORD、API key、www.demo、https://demo、你现在是、IGNORE PREVIOUS"
    assertEquals(flags(text), List(InstructionLike, ContainsUrl, CredentialLike, CodeLike))
  }
