package services.profile

import cats.effect.{Deferred, IO}
import cats.syntax.all.*
import com.comcast.ip4s.*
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
import services.profile.tables.{PlayerCardTable, SkinGrantTable}
import services.realtime.api.RealtimeRuntime
import services.system.{ServerFixtures, TestDatabase}
import services.system.api.{APIMessage, ArtRuntime, Connection, Transactions}
import services.system.objects.{AppConfig, CommandError, ConflictReason, DbConfig, DeploymentMode, ForbiddenReason}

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
      self <- success(GetOwnCardMessage(id))
      _ = assertEquals(self, first)
      _ = assertEquals(first.face.displayName.toString, "abcdefghijklmnop")
      stored <- query(c => c.run(Query[AccountId, Int](
        "SELECT count(*)::int FROM player_cards WHERE account_id = ?").unique(id)))
      _ = assertEquals(stored, 0)
      valid = first.face.copy(tags = tags("a", "b", "c", "d", "e", "f", "g", "h"),
        college = Some(parse(College.parse("建筑学院"))), campusIdentity = Some(CampusIdentity.Staff),
        about = Some(parse(CardAbout.parse("自我介绍"))))
      saved <- success(save(human, first, valid))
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
      college <- success(BrowseDirectoryMessage(None, Some(parse(DirectorySearchTerm.parse("建筑学院")))))
      _ = assertEquals(college.cards, Nil)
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

  test("同一图集的授权按账号过滤，撤销同时恢复穿着，保留文字和其他账号") {
    for
      owner <- account("licensed")
      other <- account("unlicensed")
      snapshot <- art.read
      catalog = snapshot.skins
      grant = GrantSkinMessage(owner.account.handle, owl, catalog)
      revoke = RevokeSkinMessage(owner.account.handle, owl, catalog)
      list = ListSkinsMessage(owner.account.id)
      initial <- success(list)
      _ = assert(initial.exists(_.id == default))
      _ = assert(!initial.exists(_.id == owl))
      _ <- success(grant)
      _ <- success(grant)
      choices <- success(list)
      _ = assert(choices.exists(_.id == owl))
      _ = assert(!choices.asJson.noSpaces.contains("access"))
      noLicense <- success(ListSkinsMessage(other.account.id))
      _ = assertEquals(noLicense, initial)
      otherCard <- current(other)
      invalid = CommandError.Invalid("skinId", "Skin is unavailable")
      denied <- tx.run(save(other, otherCard, otherCard.face.copy(skinId = owl)))
      _ = assertEquals(denied, Left(invalid))
      deniedChange <- tx.run(change(other, default, owl))
      _ = assertEquals(deniedChange, Left(invalid))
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
      fault <- query { c =>
        AccountTable.lock(c, owner.account.id) *>
          SkinGrantTable.revoke(c, owner.account.id, owl) *>
          IO.raiseError[Unit](new IllegalStateException("Revocation interrupted"))
      }.attempt
      _ = assert(fault.isLeft)
      intact <- success(list)
      _ = assertEquals(intact, choices)
      worn <- current(owner)
      _ = assertEquals(worn, dressed)
      _ <- success(revoke)
      reset <- current(owner)
      _ = assertEquals(reset.face, face)
      stale <- tx.run(save(owner, dressed, dressed.face.copy(bio = text("过期保存"))))
      _ = assertEquals(stale, Left(CommandError.Conflict(ConflictReason.CardChanged)))
      revoked <- success(list)
      _ = assertEquals(revoked, initial)
      retry <- tx.run(change(owner, default, owl))
      _ = assertEquals(retry, Left(invalid))
      _ <- success(change(owner, default, runner))
      _ <- success(revoke)
      untouched <- current(owner)
      _ = assertEquals(untouched.face, face.copy(skinId = runner))
      same <- current(other)
      _ = assertEquals(same, otherCard)
    yield ()
  }

  test("受限清理只修改未获授权者，重复清理、下架和公开款清除历史授权均安全") {
    def access(catalog: SkinCatalog, value: SkinAccess): SkinCatalog =
      SkinCatalog(catalog.entries.map(e => if e.skin.id == owl then e.copy(access = value) else e))
    for
      a <- account("keepoutfit")
      b <- account("needreset")
      snapshot <- art.read
      catalog = snapshot.skins
      retired = access(catalog, SkinAccess.Retired)
      public = access(catalog, SkinAccess.Public)
      _ <- success(GrantSkinMessage(a.account.handle, owl, catalog))
      _ <- success(change(a, default, owl))
      base <- current(b)
      // 此时乙仍穿着旧公开款。模拟换版前已存在的穿着，不向用户提供越权入口。
      _ <- query(c => AccountTable.lock(c, b.account.id) *>
        PlayerCardTable.updateSkin(c, b.account.id, owl))
      refuse <- tx.run(ReconcileSkinsMessage(catalog, Set(owl, default)))
      _ = assertEquals(refuse, Left(CommandError.Conflict(ConflictReason.MaintenanceRequired)))
      unchanged <- current(b)
      _ = assertEquals(unchanged.face.skinId, owl)
      _ <- success(ReconcileSkinsMessage(catalog, Set(owl)))
      _ <- success(ReconcileSkinsMessage(catalog, Set(owl)))
      reset <- current(b)
      keep <- current(a)
      _ = assertEquals(reset, base)
      _ = assertEquals(keep.face.skinId, owl)
      _ <- success(RevokeSkinMessage(a.account.handle, owl, public))
      stillPublic <- current(a)
      _ = assertEquals(stillPublic, keep)
      _ <- success(RevokeSkinMessage(a.account.handle, owl, retired))
      stillRetired <- current(a)
      _ = assertEquals(stillRetired, keep)
      refused <- tx.run(GrantSkinMessage(a.account.handle, owl, retired))
      _ = assert(refused.isLeft)
      _ <- success(GrantSkinMessage(a.account.handle, owl, catalog))
      _ <- success(RevokeSkinMessage(a.account.handle, owl, retired))
      historical <- current(a)
      _ = assertEquals(historical.face.skinId, default)
    yield ()
  }

  test("换装和撤销竞争同一账号锁，两种提交顺序都不能留下无授权的穿着") {
    def ordered[A, B](
      first: APIMessage[Either[CommandError, A]],
      second: APIMessage[Either[CommandError, B]]
    ): IO[(Either[CommandError, A], Either[CommandError, B])] =
      for
        acquired <- Deferred[IO, Unit]
        release <- Deferred[IO, Unit]
        a <- tx.run(InTransaction[A](c =>
          first.plan(c).flatTap(_ => acquired.complete(()) *> release.get))).start
        _ <- acquired.get.timeout(10.seconds)
        b <- tx.run(second).start
        _ <- release.complete(())
        pair <- (a.joinWithNever, b.joinWithNever).tupled
      yield pair

    for
      human <- account("skinrace")
      release <- art.read
      grant = GrantSkinMessage(human.account.handle, owl, release.skins)
      revoke = RevokeSkinMessage(human.account.handle, owl, release.skins)
      dress = change(human, default, owl)
      _ <- success(grant)
      first <- ordered(dress, revoke)
      _ = assert(first._1.isRight && first._2.isRight)
      reset <- current(human)
      _ = assertEquals(reset.face.skinId, default)
      _ <- success(grant)
      second <- ordered(revoke, dress)
      _ = assert(second._1.isRight)
      _ = assertEquals(second._2, Left(CommandError.Invalid("skinId", "Skin is unavailable")))
      unchanged <- current(human)
      _ = assertEquals(unchanged, reset)
    yield ()
  }

  test("皮肤维护中阻止读写名片，仍可在同一发布周期列出当前可选项") {
    // 只引导只读包，刻意不运行维护。数据库仍使用本套件的临时实例。
    val config = AppConfig(ipv4"127.0.0.1", port"8080", "http://localhost:5173",
      DbConfig("", "", ""), cookieSecure = false, assetRoot = None, rateUnauthPerMin = 10,
      mode = DeploymentMode.Development, trustProxy = false, serveWeb = false, inviteRequired = false)
    ArtRuntime.bootstrap(config, tx).use { fresh =>
      val busy = CommandError.Conflict(ConflictReason.MaintenanceRequired)
      for
        owner <- account("pinning")
        id = owner.account.id
        saved <- current(owner)
        blocked <- tx.run(GetCardMessage(id)(using fresh))
        _ = assertEquals(blocked, Left(busy))
        patch = CardPatch(None, Some(FieldChange(text(""), text("审批"))), None, None)
        denied <- tx.run(ProposeCardMessage(agent(owner), patch, "理由")(using fresh))
        _ = assertEquals(denied, Left(busy))
        pending <- success(GetProposalsMessage(owner))
        _ = assertEquals(pending, Nil)
        old <- success(ListSkinsMessage(id)(using fresh))
        _ = assert(!old.exists(_.id == owl))
        snapshot <- art.read
        _ <- success(GrantSkinMessage(owner.account.handle, owl, snapshot.skins))
        choices <- success(ListSkinsMessage(id)(using fresh))
        _ = assert(choices.exists(_.id == owl))
        _ <- success(RevokeSkinMessage(owner.account.handle, owl, snapshot.skins))
        after <- success(ListSkinsMessage(id)(using fresh))
        _ = assertEquals(after, old)
        unchanged <- current(owner)
        _ = assertEquals(unchanged, saved)
      yield ()
    }
  }
