package services.profile

import cats.effect.{Deferred, IO}
import cats.syntax.all.*
import doobie.Query
import io.circe.Json
import io.circe.syntax.*
import java.util.{Locale, UUID}
import scala.concurrent.duration.*
import services.agent.api.{DecideProposalMessage, GetProposalsMessage, ProposeCardMessage}
import services.agent.tables.CardProposalTable
import services.identity.objects.{Account, AccountId, Actor, ActorKind, Email, Handle}
import services.identity.tables.AccountTable
import services.profile.api.*
import services.profile.objects.*
import services.profile.tables.PlayerCardTable
import services.realtime.api.RealtimeRuntime
import services.system.{ServerFixtures, TestDatabase}
import services.system.api.{APIMessage, ArtRuntime, Connection, Transactions}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason}

final class CardSpec extends munit.CatsEffectSuite:
  private val fixture = ResourceSuiteLocalFixture("profile", for
    tx <- TestDatabase.isolated
    runtimes <- ServerFixtures.world(tx)
  yield (tx, runtimes._1, runtimes._3))

  override def munitFixtures = List(fixture)
  override val munitIOTimeout = 90.seconds

  private def tx: Transactions = fixture()._1
  private given art: ArtRuntime = fixture()._2
  private given realtime: RealtimeRuntime = fixture()._3

  private def parse[A](result: Either[String, A]): A = result.fold(fail(_), identity)
  private def ok[A](result: Either[CommandError, A]): A = result.fold(e => fail(e.toString), identity)
  private def success[A](request: APIMessage[Either[CommandError, A]]): IO[A] =
    tx.run(request).map(ok)

  private final case class InTransaction[A](
    body: Connection => IO[Either[CommandError, A]]
  ) extends APIMessage[Either[CommandError, A]]:
    def plan(connection: Connection): IO[Either[CommandError, A]] = body(connection)

  private def query[A](body: Connection => IO[A]): IO[A] =
    success(InTransaction[A](connection => body(connection).map(Right(_))))

  private def account(name: String): IO[Actor] =
    for
      uuid <- IO(UUID.randomUUID())
      id = Json.fromString(uuid.toString).as[AccountId].fold(e => fail(e.getMessage), identity)
      record = Account(id, parse(Email.parse(name + "@example.org")), parse(Handle.parse(name)))
      inserted <- query(c => AccountTable.insert(c, record, "test-only-hash"))
      _ <- IO(assert(inserted))
    yield Actor(record, ActorKind.Human)

  private val owl = parse(SkinId.parse("agent.owl"))
  private val runner = parse(SkinId.parse("campus.runner"))
  private val default = SkinId.default
  private def text(s: String): CardBio = parse(CardBio.parse(s))
  private def tags(items: String*) = items.toList.map(s => parse(InterestTag.parse(s)))
  private def current(actor: Actor) = success(GetCardMessage(actor.account.id))
  private def agent(actor: Actor): Actor = actor.copy(via = ActorKind.Agent)
  private def save(owner: Actor, card: PlayerCard, face: CardFace) =
    PutCardMessage(owner, FieldChange(card.face, face))
  private def change(actor: Actor, previous: SkinId, target: SkinId) =
    ChangeSkinMessage(actor, ChangeSkinRequest(previous, target))

  test("公开目录按 C 顺序返回 20 + 5 张卡，百分号与下划线按字面搜索") {
    val term = parse(DirectorySearchTerm.parse("A_B"))
    def search(raw: String) = success(BrowseDirectoryMessage(None, Some(parse(DirectorySearchTerm.parse(raw)))))
    for
      actors <- (0 until 25).toList.traverse(i => account(f"directory$i%02d"))
      hidden <- account("untouched")
      _ <- actors.zipWithIndex.traverse_ { (actor, i) =>
        current(actor).flatMap { card =>
          val name = if i == 0 then "Lin Xiao %" else "美术社"
          val next = card.face.copy(tags = tags("a_b", "Art"),
            displayName = parse(DisplayName.parse(name)),
            about = Some(parse(CardAbout.parse("公开的长介绍"))))
          success(save(actor, card, next))
        }
      }
      old <- current(hidden)
      _ <- success(save(hidden, old, old.face.copy(tags = tags("acb"),
        about = Some(parse(CardAbout.parse("Art A_B Lin"))))))
      first <- success(BrowseDirectoryMessage(None, Some(term)))
      second <- success(BrowseDirectoryMessage(first.next, Some(term)))
      _ = assertEquals(first.cards.size, 20)
      _ = assertEquals(first.next, Some(actors(19).account.handle))
      _ = assertEquals(second.cards.size, 5)
      _ = assertEquals(second.next, None)
      _ = assertEquals((first.cards ++ second.cards).map(_.accountId), actors.map(_.account.id))
      _ = assert(first.cards.forall(_.face.about.isDefined))
      _ = assert(!first.asJson.noSpaces.contains("email"))
      _ = assert(!first.asJson.noSpaces.contains("session"))
      _ = assert(!first.asJson.noSpaces.contains("note"))
      last20 <- success(BrowseDirectoryMessage(Some(actors(4).account.handle), Some(term)))
      _ = assertEquals((last20.cards.length, last20.next), (20, Option.empty[Handle]))
      all <- success(BrowseDirectoryMessage(None, None))
      _ = assertEquals(all.cards.size, 20)
      lin <- search("LIN")
      percent <- search("%")
      _ = assertEquals(lin.cards.map(_.accountId), List(actors.head.account.id))
      _ = assertEquals(percent, lin)
      noMatch <- search("unseenkeyword")
      _ = assertEquals(noMatch, DirectoryPage(Nil, None))
      raw = "İ" * 20
      bound <- query(c => c.run(Query[DirectorySearchTerm, String]("SELECT ?::text")
        .unique(parse(DirectorySearchTerm.parse(raw)))))
      _ = assertEquals(bound, raw.toLowerCase(Locale.ROOT))
      ids = actors.map(_.account.id).toSet
      bulk <- query(c => PlayerCardTable.cardsOf(c, ids))
      _ = assertEquals(bulk.keySet, ids)
    yield ()
  }

  test("未建名片按需生成，失败保存不覆盖旧资料，省略可选字段时清空") {
    for
      human <- account("abcdefghijklmnopqrst")
      id = human.account.id
      first <- current(human)
      self <- success(GetOwnCardByAgentMessage(id))
      _ = assertEquals(self, first)
      _ = assertEquals(first.face.displayName.toString, "abcdefghijklmnop")
      stored <- query(c => c.run(Query[AccountId, Int](
        "SELECT count(*)::int FROM player_cards WHERE account_id = ?").unique(id)))
      _ = assertEquals(stored, 0)
      valid = first.face.copy(tags = tags("a", "b", "c", "d", "e", "f", "g", "h"),
        about = Some(parse(CardAbout.parse("自我介绍"))))
      saved <- success(save(human, first, valid))
      aboutOnly <- success(BrowseDirectoryMessage(None, Some(parse(DirectorySearchTerm.parse("自我介绍")))))
      _ = assert(!aboutOnly.cards.exists(_.accountId == id))
      _ <- List(valid.tags ++ tags("i"), tags("a", " a ")).traverse_ { items =>
        tx.run(save(human, saved, valid.copy(tags = items))).map(result =>
          assertEquals(result, Left(CommandError.Invalid("tags", "Too many or duplicate tags"))))
      }
      rejected <- tx.run(save(agent(human), saved, first.face))
      _ = assertEquals(rejected, Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
      still <- current(human)
      _ = assertEquals(still, saved)
      _ <- success(save(human, saved, first.face))
      after <- current(human)
      _ = assertEquals(after, first)
    yield ()
  }

  test("并发建议受 24 小时限制，拒绝及批准竞争时只有一个结果") {
    val patch = CardPatch(None, Some(FieldChange(text(""), text("待审批"))), None, None)
    for
      owner <- account("proposal")
      other <- account("notowner")
      id = owner.account.id
      attempt = tx.run(ProposeCardMessage(agent(owner), patch, "  建议  "))
      pair <- (attempt, attempt).parTupled
      results = List(pair._1, pair._2)
      _ = assertEquals(results.count(_.isRight), 1)
      _ = assertEquals(results.flatMap(_.left.toOption),
        List(CommandError.Conflict(ConflictReason.ProposalDailyLimit)))
      proposal = results.flatMap(_.toOption).head
      _ = assertEquals(proposal.note, "建议")
      _ = assertEquals(proposal.patch, patch)
      original <- current(owner)
      pending <- success(GetProposalsMessage(owner))
      _ = assertEquals(pending, List(proposal))
      wrongOwner <- tx.run(DecideProposalMessage(other, proposal.id, true))
      missing = CommandError.NotFound("proposal")
      _ = assertEquals(wrongOwner, Left(missing))
      forbidden <- tx.run(GetProposalsMessage(agent(owner)))
      _ = assertEquals(forbidden, Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
      approve = DecideProposalMessage(owner, proposal.id, true)
      reject = DecideProposalMessage(owner, proposal.id, false)
      failure = CommandError.Conflict(ConflictReason.CardChanged)
      rolled <- tx.run(InTransaction[Unit](c =>
        c.beforeCommit(IO.pure(Left(failure))) *> approve.plan(c)))
      _ = assertEquals(rolled, Left(failure))
      unchanged <- current(owner)
      _ = assertEquals(unchanged, original)
      stillPending <- success(GetProposalsMessage(owner))
      _ = assertEquals(stillPending, pending)
      ready <- Deferred[IO, Unit]
      fiber <- tx.run(InTransaction[Unit](c =>
        approve.plan(c).flatMap(result => ready.complete(()) *> IO.never.as(result)))).start
      _ <- ready.get.timeout(5.seconds)
      _ <- fiber.cancel
      restored <- current(owner)
      _ = assertEquals(restored, original)
      winner <- (tx.run(approve), tx.run(reject)).parTupled
      _ = assertEquals(List(winner._1, winner._2).count(_.isRight), 1)
      _ = assertEquals(List(winner._1, winner._2).flatMap(_.left.toOption), List(missing))
      finalCard <- current(owner)
      _ = assertEquals(finalCard.face.bio, if winner._1.isRight then text("待审批") else text(""))
      remaining <- success(GetProposalsMessage(owner))
      _ = assertEquals(remaining, Nil)
      before <- query(c => CardProposalTable.countSince(c, id, proposal.createdAt.plusSeconds(-1)))
      at <- query(c => CardProposalTable.countSince(c, id, proposal.createdAt))
      _ = assertEquals((before, at), (1, 0))
    yield ()
  }

  test("批准只改提交的字段，保留后续换装，原值过期时保留待办") {
    for
      owner <- account("approval")
      card <- current(owner)
      about = parse(CardAbout.parse("长介绍"))
      saved <- success(save(owner, card, card.face.copy(about = Some(about), tags = tags("行走"))))
      patch = CardPatch(None, None, None, Some(FieldChange(Some(about), None)))
      proposal <- success(ProposeCardMessage(agent(owner), patch, "删去过时介绍"))
      pending <- success(GetProposalsMessage(owner))
      _ = assertEquals(pending, List(proposal))
      dressed <- success(change(owner, default, runner))
      _ = assertEquals(dressed.face, saved.face.copy(skinId = runner))
      stale <- tx.run(save(owner, saved, saved.face.copy(bio = text("新简介"))))
      _ = assertEquals(stale, Left(CommandError.Conflict(ConflictReason.CardChanged)))
      staleSkin <- tx.run(change(owner, default, default))
      _ = assertEquals(staleSkin, Left(CommandError.Conflict(ConflictReason.SkinChanged)))
      _ <- success(DecideProposalMessage(owner, proposal.id, true))
      updated <- current(owner)
      _ = assertEquals(updated.face, dressed.face.copy(about = None))
      another <- account("overlap")
      old <- current(another)
      suggestion = CardPatch(None, Some(FieldChange(text(""), text("建议"))), None, None)
      next <- success(ProposeCardMessage(agent(another), suggestion, "补充简介"))
      _ <- success(save(another, old, old.face.copy(bio = text("主人的修改"))))
      conflict <- tx.run(DecideProposalMessage(another, next.id, true))
      _ = assertEquals(conflict, Left(CommandError.Conflict(ConflictReason.CardChanged)))
      outstanding <- success(GetProposalsMessage(another))
      _ = assertEquals(outstanding, List(next))
      _ <- success(DecideProposalMessage(another, next.id, false))
    yield ()
  }

  test("全部账号都能用目录中的形象，两种换装入口都拒绝未知编号") {
    for
      owner <- account("owl_owner")
      other <- account("owl_peer")
      choices <- success(ListSkinsMessage())
      _ = assert(choices.exists(_.id == default) && choices.exists(_.id == owl))
      _ = assert(!choices.asJson.noSpaces.contains("access"))
      first <- current(other)
      edited <- success(save(other, first, first.face.copy(skinId = owl)))
      _ = assertEquals(edited.face.skinId, owl)
      paused <- tx.run(change(agent(owner), default, owl))
      _ = assert(paused.left.exists {
        case CommandError.Paused(reasons) => reasons.nonEmpty
        case _ => false
      })
      original <- current(owner)
      face = original.face.copy(bio = text("未改变的简介"), tags = tags("夜行", "风景"))
      _ <- success(save(owner, original, face))
      dressed <- success(change(owner, default, owl))
      _ = assertEquals(dressed.face, face.copy(skinId = owl))
      same <- success(change(owner, owl, owl))
      _ = assertEquals(same, dressed)
      stale <- tx.run(change(owner, default, runner))
      _ = assertEquals(stale, Left(CommandError.Conflict(ConflictReason.SkinChanged)))
      absent = parse(SkinId.parse("not-in-catalog"))
      invalid = CommandError.Invalid("skinId", "Skin is unavailable")
      full <- tx.run(save(owner, dressed, dressed.face.copy(skinId = absent)))
      _ = assertEquals(full, Left(invalid))
      single <- tx.run(change(owner, owl, absent))
      _ = assertEquals(single, Left(invalid))
      _ <- assertIO(current(owner), dressed)
      _ <- success(change(owner, owl, default))
      _ <- assertIO(current(other), edited)
    yield ()
  }

  test("并发更换同一套形象时，仅一项能命中原值") {
    for
      user <- account("skin_race")
      pair <- (tx.run(change(user, default, owl)), tx.run(change(user, default, runner))).parTupled
      results = List(pair._1, pair._2)
      _ = assertEquals(results.count(_.isRight), 1)
      _ = assert(results.contains(Left(CommandError.Conflict(ConflictReason.SkinChanged))))
      stored <- current(user)
    yield assertEquals(results.collect { case Right(card) => card }, List(stored))
  }
