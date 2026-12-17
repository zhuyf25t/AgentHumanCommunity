package services.identity

import cats.effect.{Deferred, IO, Ref}
import cats.syntax.all.*
import com.comcast.ip4s.*
import scala.concurrent.duration.*
import services.identity.api.*
import services.identity.objects.*
import services.identity.tables.*
import services.identity.utils.CredentialSecrets
import services.system.TestDatabase
import services.system.api.{APIMessage, Connection, RetryTransaction, Transactions}
import services.system.objects.{AppConfig, CommandError, ConflictReason, DeploymentMode, ForbiddenReason, Timestamp}

/** The entire suite owns a private PostgreSQL. Each test registers distinct accounts. */
final class IdentitySpec extends munit.CatsEffectSuite:
  override val munitIOTimeout: Duration = 180.seconds
  private val database = ResourceSuiteLocalFixture("identity-postgres", TestDatabase.initialized)
  override def munitFixtures = List(database)
  private def tx: Transactions = database()._2
  private def config(invite: Boolean): AppConfig =
    AppConfig(host"127.0.0.1", port"8080", "http://localhost:8080", database()._1,
      false, None, 30, DeploymentMode.Development, false, false, invite)

  private def parsed[A](value: Either[String, A]): A = value.fold(message => fail(message), identity)
  private val password = parsed(Password.parse("Identity tests only"))
  private val wrong = parsed(Password.parse("Not the same password"))
  private val inviteDenied = CommandError.Forbidden(ForbiddenReason.Invite)
  private val humanOnly = CommandError.Forbidden(ForbiddenReason.HumanOnly)
  private val noCode = CommandError.NotFound("pairingCode")

  private def request(name: String, invite: Option[String] = None): RegisterRequest =
    RegisterRequest(parsed(Email.parse(s"$name@example.org")), password, parsed(Handle.parse(name)), invite)

  private def register(name: String): IO[SessionIssued] =
    accepted(RegisterMessage(request(name))(using config(false)))

  private def invited(name: String, code: InviteCode): RegisterMessage =
    val normalizedInput = code.value.toLowerCase(java.util.Locale.ROOT).grouped(4).mkString(" - ")
    RegisterMessage(request(name, Some(normalizedInput)))(using config(true))

  private def login(session: SessionIssued): LoginMessage =
    LoginMessage(LoginRequest(session.actor.account.email, password))

  private def cookie(session: SessionIssued): ResolveActorMessage =
    ResolveActorMessage(Some(session.session), None)

  private def bearer(credential: AgentCredential): ResolveActorMessage =
    ResolveActorMessage(None, Some(credential.token))

  private def pairWith(issued: PairingCodeIssued): PairAgentMessage =
    PairAgentMessage(PairRequest(issued.code))

  private def accepted[A](message: APIMessage[Either[CommandError, A]]): IO[A] =
    tx.run(message).map(_.fold(error => fail(s"Unexpected rejection: $error"), identity))

  private def rejected[A](message: APIMessage[Either[CommandError, A]], expected: CommandError): IO[Unit] =
    tx.run(message).map(result => assertEquals(result.swap.toOption, Some(expected)))

  private def inspect[A](f: Connection => IO[A]): IO[A] =
    accepted(new APIMessage[Either[CommandError, A]]:
      override def plan(connection: Connection): IO[Either[CommandError, A]] =
        f(connection).map(Right(_))
    )

  private def usage(code: InviteCode): IO[InviteCodeRecord] =
    accepted(ListInviteCodesMessage()).map(_.find(_.code == code).getOrElse(fail("Missing invitation")))

  test("并发争抢最后一个名额，注册冲突回滚邀请用量") {
    for
      first <- accepted(CreateInviteCodeMessage(1, 14, "🍵" * 65))
      results <- List("contest_a", "contest_b").parTraverse(name => tx.run(invited(name, first)))
      winner <- IO.fromOption(results.collectFirst { case Right(value) => value })(
        new IllegalStateException("No registration won"))
      _ <- IO(assertEquals(results.collect { case Left(error) => error }, List(inviteDenied)))
      record <- usage(first)
      _ <- IO {
        assertEquals(record.used, 1)
        assertEquals(record.note, "🍵" * 60)
        assert(record.expiresAt.nonEmpty)
      }
      _ <- assertIO(inspect(c => InviteCodeTable.create(c, first, 100, 20, "replacement")), false)
      _ <- assertIO(usage(first), record)
      second <- accepted(CreateInviteCodeMessage(1, 14, "rollback"))
      duplicate = request("next_owner", Some(second.value)).copy(
        email = parsed(Email.parse(winner.actor.account.email.value.toUpperCase(java.util.Locale.ROOT))),
        handle = winner.actor.account.handle)
      _ <- rejected(RegisterMessage(duplicate)(using config(true)), CommandError.Conflict(ConflictReason.Email))
      _ <- rejected(RegisterMessage(duplicate.copy(email = request("next_owner").email))(using config(true)),
        CommandError.Conflict(ConflictReason.Handle))
      _ <- assertIO(usage(second).map(_.used), 0)
      other <- accepted(invited("next_owner", second))
      _ <- assertIO(usage(second).map(_.used), 1)
      _ <- rejected(RegisterMessage(request("no_invite"))(using config(true)), inviteDenied)
      _ <- rejected(RegisterMessage(request("invalid_invite", Some("bad")))(using config(true)), inviteDenied)
      _ <- accepted(RegisterMessage(request("open_signup", Some("bad")))(using config(false)))
      third <- accepted(CreateInviteCodeMessage(3, 14, "stopped"))
      _ <- accepted(StopInviteCodeMessage(third))
      _ <- rejected(invited("stopped_signup", third), inviteDenied)
      _ <- assertIO(usage(third).map(_.used), 0)
      ids = Set(winner.actor.account.id, other.actor.account.id)
      _ <- assertIO(inspect(c => AccountTable.lockAll(c, ids)), ids)
      handles <- inspect(c => AccountTable.handles(c, ids))
      _ <- IO(assertEquals(handles.keySet, ids))
    yield ()
  }

  test("认证不泄露未知邮箱，过期立即拒绝，定期清理保留绑定") {
    for
      owner <- register("session_owner")
      other <- accepted(login(owner))
      _ <- IO(assert(owner.session != other.session))
      _ <- rejected(LoginMessage(LoginRequest(owner.actor.account.email, wrong)), CommandError.Unauthenticated)
      _ <- rejected(LoginMessage(LoginRequest(request("nobody").email, wrong)), CommandError.Unauthenticated)
      _ <- rejected(ResolveActorMessage(None, None), CommandError.Unauthenticated)
      _ <- rejected(ResolveActorMessage(Some(owner.session), Some(AgentToken.fromBearer("unknown"))),
        CommandError.Invalid("credentials", "Use one credential"))
      _ <- assertIO(accepted(cookie(owner)), owner.actor)
      issued <- accepted(IssuePairingCodeMessage(owner.actor))
      agent <- accepted(pairWith(issued))
      pending <- accepted(IssuePairingCodeMessage(owner.actor))
      id = owner.actor.account.id
      _ <- assertIO(inspect(c => AccountFixtures.hasDigests(c, id, owner.session, agent.token, pending.code)), true)
      _ <- assertIO(inspect(c => AccountFixtures.expireSessions(c, id)), 2)
      _ <- assertIO(inspect(c => AccountFixtures.expireCode(c, id)), 1)
      _ <- rejected(cookie(owner), CommandError.Unauthenticated)
      _ <- rejected(cookie(other), CommandError.Unauthenticated)
      _ <- rejected(pairWith(pending), noCode)
      _ <- assertIO(accepted(PruneExpiredCredentialsMessage()), 3)
      _ <- assertIO(accepted(PruneExpiredCredentialsMessage()), 0)
      _ <- assertIO(accepted(bearer(agent)), owner.actor.copy(via = ActorKind.Agent))
    yield ()
  }

  test("换码失效，十个独立事务仅能成功兑换一次") {
    for
      owner <- register("pair_once")
      prior <- accepted(IssuePairingCodeMessage(owner.actor))
      current <- accepted(IssuePairingCodeMessage(owner.actor))
      _ <- rejected(pairWith(prior), noCode)
      _ <- assertIO(accepted(GetAgentLinkMessage(owner.actor)), AgentLink.Unpaired)
      results <- List.fill(10)(pairWith(current)).parTraverse(message => tx.run(message))
      failures = results.collect { case Left(error) => error }
      _ <- IO(assertEquals(failures, List.fill(9)(noCode)))
      winner <- IO.fromOption(results.collectFirst { case Right(value) => value })(
        new IllegalStateException("No redemption won"))
      _ <- assertIO(accepted(bearer(winner)), owner.actor.copy(via = ActorKind.Agent))
      _ <- assertIO(inspect(c => PairingCodeTable.owner(c, current.code)), None)
      date <- inspect(c => AgentLinkTable.pairedAt(c, owner.actor.account.id))
      _ <- IO(assert(date.nonEmpty))
      _ <- assertIO(accepted(GetAgentLinkMessage(owner.actor)), AgentLink.Paired(date.getOrElse(fail("Missing date"))))
      _ <- assertIO(inspect(c => AgentLinkTable.rotateAgentToken(c, owner.actor.account.id, winner.token)), false)
      _ <- assertIO(inspect(c => AgentLinkTable.pairedAt(c, owner.actor.account.id)), date)
    yield ()
  }

  test("换绑与撤销即时失效，未用码与浏览器会话独立") {
    for
      owner <- register("rotate_link")
      issued <- accepted(IssuePairingCodeMessage(owner.actor))
      old <- accepted(pairWith(issued))
      actor <- accepted(bearer(old))
      _ <- rejected(GetAgentLinkMessage(actor), humanOnly)
      _ <- rejected(IssuePairingCodeMessage(actor), humanOnly)
      _ <- rejected(RevokeAgentMessage(actor), humanOnly)
      next <- accepted(IssuePairingCodeMessage(owner.actor))
      _ <- assertIO(accepted(bearer(old)), actor)
      replacement <- accepted(pairWith(next))
      _ <- rejected(bearer(old), CommandError.Unauthenticated)
      _ <- assertIO(accepted(bearer(replacement)), actor)
      pending <- accepted(IssuePairingCodeMessage(owner.actor))
      _ <- accepted(RevokeAgentMessage(owner.actor))
      _ <- accepted(RevokeAgentMessage(owner.actor))
      _ <- rejected(bearer(replacement), CommandError.Unauthenticated)
      _ <- assertIO(accepted(GetAgentLinkMessage(owner.actor)), AgentLink.Unpaired)
      _ <- accepted(pairWith(pending))
      _ <- assertIO(accepted(RevokeAgentByHandleMessage(owner.actor.account.handle)), true)
      _ <- assertIO(accepted(RevokeAgentByHandleMessage(owner.actor.account.handle)), false)
      _ <- assertIO(accepted(cookie(owner)), owner.actor)
    yield ()
  }

  private final case class Binding(
    matches: SessionToken => Boolean,
    expiry: Connection => IO[Option[Timestamp]]
  )

  private def handshake(owner: SessionIssued): IO[Binding] =
    for
      result <- Deferred[IO, Binding]
      msg = ResolveActorMessage(Some(owner.session), None, Some((matches, expiry) =>
        result.complete(Binding(matches, expiry)).void))
      _ <- assertIO(accepted(msg), owner.actor)
      binding <- result.get
    yield binding

  test("同账号两份登录的连接独立，回滚不会触发断开") {
    for
      a <- register("independent")
      b <- accepted(login(a))
      pageA <- handshake(a)
      pageA2 <- handshake(a)
      pageB <- handshake(b)
      _ <- IO {
        assert(pageA.matches(a.session) && pageA2.matches(a.session))
        assert(!pageA.matches(b.session) && !pageB.matches(a.session))
      }
      _ <- assertIO(inspect(pageA.expiry).map(_.nonEmpty), true)
      closed <- Ref.of[IO, List[SessionToken]](Nil)
      exit = LogoutMessage(Some(a.session))(using token => closed.update(token :: _))
      abort = new APIMessage[Either[CommandError, Unit]]:
        override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
          exit.plan(connection).as(Left(CommandError.Unauthenticated))
      _ <- rejected(abort, CommandError.Unauthenticated)
      _ <- assertIO(closed.get.map(_.isEmpty), true)
      _ <- assertIO(accepted(cookie(a)), a.actor)
      _ <- accepted(exit)
      _ <- accepted(exit)
      _ <- accepted(LogoutMessage(None)(using token => closed.update(token :: _)))
      _ <- assertIO(closed.get.map(_.map(pageA.matches)), List(true, true))
      _ <- rejected(cookie(a), CommandError.Unauthenticated)
      _ <- assertIO(inspect(pageA.expiry), None)
      _ <- assertIO(inspect(pageA2.expiry), None)
      _ <- assertIO(inspect(pageB.expiry).map(_.nonEmpty), true)
      _ <- assertIO(accepted(cookie(b)), b.actor)
    yield ()
  }

  test("封禁与登录并发，解封不复活旧凭证或配对码") {
    for
      a <- register("blocked_owner")
      b <- accepted(login(a))
      issued <- accepted(IssuePairingCodeMessage(a.actor))
      agent <- accepted(pairWith(issued))
      pending <- accepted(IssuePairingCodeMessage(a.actor))
      handle = a.actor.account.handle
      concurrent <- (accepted(BanAccountMessage(handle, 1, "🍵" * 210)), tx.run(login(a))).parTupled
      _ <- concurrent._2 match
        case Right(raced) => rejected(cookie(raced), CommandError.Unauthenticated)
        case Left(err) => IO(assertEquals(err, CommandError.Forbidden(ForbiddenReason.Banned)))
      _ <- rejected(login(a), CommandError.Forbidden(ForbiddenReason.Banned))
      _ <- rejected(LoginMessage(LoginRequest(a.actor.account.email, wrong)), CommandError.Unauthenticated)
      _ <- rejected(IssuePairingCodeMessage(a.actor), CommandError.Unauthenticated)
      _ <- accepted(UnbanAccountMessage(handle))
      _ <- rejected(UnbanAccountMessage(handle), CommandError.NotFound("ban"))
      _ <- rejected(cookie(a), CommandError.Unauthenticated)
      _ <- rejected(cookie(b), CommandError.Unauthenticated)
      _ <- rejected(bearer(agent), CommandError.Unauthenticated)
      _ <- rejected(pairWith(pending), noCode)
      fresh <- accepted(login(a))
      _ <- assertIO(accepted(cookie(fresh)), a.actor)
    yield ()
  }

  test("摘要冲突只重试完整事务，碰撞耗尽后配对码仍然有效") {
    for
      a <- register("collision_a")
      b <- register("collision_b")
      issued <- accepted(IssuePairingCodeMessage(a.actor))
      existing <- accepted(pairWith(issued))
      pending <- accepted(IssuePairingCodeMessage(b.actor))
      repeated <- inspect { c =>
        for
          _ <- AccountTable.lock(c, b.actor.account.id)
          _ <- PairingCodeTable.clearPrevious(c, b.actor.account.id, pending.code)
          _ <- PairingCodeTable.issue(c, b.actor.account.id, pending.code)
        yield ()
      }.attempt
      _ <- IO(assert(repeated.left.exists(_.isInstanceOf[RetryTransaction])))
      _ <- assertIO(inspect(c => PairingCodeTable.owner(c, pending.code)), Some(b.actor.account.id))
      attempts <- Ref.of[IO, Int](0)
      failed <- inspect { c =>
        for
          _ <- attempts.update(_ + 1)
          taken <- PairingCodeTable.consume(c, b.actor.account.id, pending.code)
          _ <- IO(assert(taken))
          _ <- AgentLinkTable.rotateAgentToken(c, b.actor.account.id, existing.token)
        yield ()
      }.attempt
      _ <- IO(assert(failed.left.exists(_.isInstanceOf[RetryTransaction])))
      _ <- assertIO(attempts.get, 3)
      _ <- assertIO(accepted(bearer(existing)), a.actor.copy(via = ActorKind.Agent))
      _ <- accepted(pairWith(pending))
      retry <- Ref.of[IO, Int](0)
      next <- inspect { c =>
        for
          n <- retry.getAndUpdate(_ + 1)
          token <- if n == 0 then IO.pure(a.session) else CredentialSecrets.newSession()
          _ <- HumanSessionTable.addSession(c, b.actor.account.id, token)
        yield token
      }
      _ <- assertIO(retry.get, 2)
      _ <- assertIO(accepted(ResolveActorMessage(Some(next), None)), b.actor)
      _ <- assertIO(accepted(cookie(a)), a.actor)
    yield ()
  }
