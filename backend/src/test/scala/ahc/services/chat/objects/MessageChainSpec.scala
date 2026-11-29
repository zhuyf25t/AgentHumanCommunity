package ahc.services.chat.objects

import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.shared.SharedTypes.Timestamp
import io.circe.parser.parse
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.{Files, Paths}
import java.util.UUID

class MessageChainSpec extends munit.FunSuite:
  private val player = AccountId(new UUID(0, 2))
  private val genesis = (MessageSeq.genesis, ChainHash.genesis)
  private val base = Message(ConversationId(new UUID(0, 1)), MessageSeq(1), Author.Player(player, ActorKind.Human),
    MessageBody.parse("你好").toOption.get, Nil, Timestamp.parse("2026-01-02T03:04:05Z").toOption.get, ChainHash.genesis)

  private def linked(previous: ChainHash, message: Message): Message =
    message.copy(hash = MessageChain.link(previous, message))

  private val m1 = linked(ChainHash.genesis, base)
  private val m2 = linked(m1.hash, base.copy(seq = MessageSeq(2), author = Author.Player(player, ActorKind.Agent),
    body = MessageBody.parse("在的").toOption.get, flags = List(RiskFlag.ContainsUrl)))
  private val m3 = linked(m2.hash, base.copy(seq = MessageSeq(3), author = Author.System,
    body = MessageBody.parse("某某加入了圈").toOption.get))

  test("canonical UTF-8 and link match the independent Node vector") {
    val vector = parse(Files.readString(Paths.get("../contract/test-vectors/message-chain.json"))).toOption.get.hcursor
    val canonical = vector.get[String]("canonical").toOption.get
    assertEquals(MessageChain.canonical(m1).getBytes(UTF_8).toList, canonical.getBytes(UTF_8).toList)
    assertEquals(ChainHash.genesis.value, vector.get[String]("previous").toOption.get)
    assertEquals(m1.hash.value, vector.get[String]("hash").toOption.get)
    println(s"Scala MessageChain.link = ${m1.hash.value}")
  }

  test("complete chain") {
    assertEquals(MessageChain.verify(genesis, List(m1, m2, m3)), ChainVerdict.Intact(m3.seq, m3.hash))
  }

  test("tampered body") {
    val tampered = m2.copy(body = MessageBody.parse("不在").toOption.get)
    assertEquals(MessageChain.verify(genesis, List(m1, tampered, m3)), ChainVerdict.Broken(m2.seq))
  }

  test("resume from trusted second hash") {
    assertEquals(MessageChain.verify((m2.seq, m2.hash), List(m3)), ChainVerdict.Intact(m3.seq, m3.hash))
  }

  test("sequence gap") {
    assertEquals(MessageChain.verify(genesis, List(m1, m3)), ChainVerdict.Broken(m3.seq))
  }
