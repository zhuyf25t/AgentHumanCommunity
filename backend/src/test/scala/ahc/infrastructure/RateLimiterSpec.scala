package ahc.infrastructure

import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{IO, Ref}
import cats.effect.std.CyclicBarrier
import cats.syntax.all.*
import munit.CatsEffectSuite

import java.time.Instant
import java.util.UUID

class RateLimiterSpec extends CatsEffectSuite:
  private val start = Instant.parse("2026-01-01T00:00:00Z")
  private val first = AccountId(new UUID(0L, 1L))
  private val second = AccountId(new UUID(0L, 2L))
  private val agent = RateKey.Account(first, ActorKind.Agent)
  private val human = RateKey.Account(first, ActorKind.Human)
  private val ip = RateKey.Ip("192.0.2.10")
  private val allowed: Either[CommandError, Unit] = Right(())

  private def denied(retryMs: Long): Either[CommandError, Unit] = Left(CommandError.RateLimited(retryMs))

  private def scenario(maxKeys: Int = 100_000)(run: (Ref[IO, Timestamp], RateLimiter) => IO[Unit]): IO[Unit] =
    for
      clock <- Ref.of[IO, Timestamp](Timestamp.fromInstant(start))
      limiter <- RateLimiter.live(RateLimits.default, clock.get, maxKeys)
      _ <- run(clock, limiter)
    yield ()

  private def setMillis(clock: Ref[IO, Timestamp], millis: Long): IO[Unit] =
    clock.set(Timestamp.fromInstant(start.plusMillis(millis)))

  private def takes(limiter: RateLimiter, key: RateKey, count: Int): IO[List[Either[CommandError, Unit]]] =
    List.fill(count)(limiter.take(key)).sequence

  test("R1/R2 Agent burst is five and fractional refill admits a request exactly at 1000 ms") {
    scenario() { (clock, limiter) =>
      for
        initial <- takes(limiter, agent, 6)
        _ <- setMillis(clock, 999)
        before <- limiter.take(agent)
        _ <- setMillis(clock, 1000)
        refilled <- takes(limiter, agent, 2)
      yield
        assertEquals(initial, List.fill(5)(allowed) :+ denied(1000))
        assertEquals(before, denied(1))
        assertEquals(refilled, List(allowed, denied(1000)))
    }
  }

  test("R3 Human burst is twenty and refills one token in 200 ms") {
    scenario() { (clock, limiter) =>
      for
        initial <- takes(limiter, human, 21)
        _ <- setMillis(clock, 200)
        refilled <- takes(limiter, human, 2)
      yield
        assertEquals(initial, List.fill(20)(allowed) :+ denied(200))
        assertEquals(refilled, List(allowed, denied(200)))
    }
  }

  test("R4 IP burst is ten and refills one token in 6000 ms") {
    scenario() { (clock, limiter) =>
      for
        initial <- takes(limiter, ip, 11)
        _ <- setMillis(clock, 6000)
        refilled <- takes(limiter, ip, 2)
      yield
        assertEquals(initial, List.fill(10)(allowed) :+ denied(6000))
        assertEquals(refilled, List(allowed, denied(6000)))
    }
  }

  test("R5 credential kinds, accounts and IP addresses use independent buckets") {
    scenario() { (_, limiter) =>
      val otherAgent = RateKey.Account(second, ActorKind.Agent)
      val otherIp = RateKey.Ip("192.0.2.11")
      for
        firstAgent <- takes(limiter, agent, 6)
        sameHuman <- takes(limiter, human, 21)
        nextAgent <- takes(limiter, otherAgent, 6)
        firstIp <- takes(limiter, ip, 11)
        nextIp <- takes(limiter, otherIp, 11)
        stillEmpty <- limiter.take(agent)
      yield
        assertEquals(firstAgent, List.fill(5)(allowed) :+ denied(1000))
        assertEquals(sameHuman, List.fill(20)(allowed) :+ denied(200))
        assertEquals(nextAgent, firstAgent)
        assertEquals(firstIp, List.fill(10)(allowed) :+ denied(6000))
        assertEquals(nextIp, firstIp)
        assertEquals(stillEmpty, denied(1000))
    }
  }

  test("R6 twenty barrier-released takes admit exactly five requests for one Agent") {
    scenario() { (_, limiter) =>
      for
        barrier <- CyclicBarrier[IO](20)
        attempts <- List.fill(20)(barrier.await *> limiter.take(agent)).parSequence
      yield
        assertEquals(attempts.count(_ == allowed), 5)
        assertEquals(attempts.count(_ == denied(1000)), 15)
    }
  }

  test("R7 one hundred rejected takes preserve fractional refill") {
    scenario() { (clock, limiter) =>
      for
        initial <- takes(limiter, agent, 5)
        _ <- setMillis(clock, 500)
        rejected <- takes(limiter, agent, 100)
        _ <- setMillis(clock, 1000)
        refilled <- takes(limiter, agent, 2)
      yield
        assertEquals(initial, List.fill(5)(allowed))
        assertEquals(rejected, List.fill(100)(denied(500)))
        assertEquals(refilled, List(allowed, denied(1000)))
    }
  }

  test("R8 prune removes full buckets and preserves the behavior of full and partial buckets") {
    scenario() { (clock, limiter) =>
      val seed = (target: RateLimiter) => takes(target, human, 1) *> takes(target, agent, 2)
      for
        control <- RateLimiter.live(RateLimits.default, clock.get)
        _ <- seed(limiter)
        _ <- seed(control)
        before <- limiter.size
        _ <- setMillis(clock, 1000)
        removed <- limiter.prune
        after <- limiter.size
        partial <- takes(limiter, agent, 5)
        controlPartial <- takes(control, agent, 5)
        full <- takes(limiter, human, 21)
        controlFull <- takes(control, human, 21)
      yield
        assertEquals(before, 2)
        assertEquals(removed, 1)
        assertEquals(after, 1)
        assertEquals(partial, List.fill(4)(allowed) :+ denied(1000))
        assertEquals(partial, controlPartial)
        assertEquals(full, List.fill(20)(allowed) :+ denied(200))
        assertEquals(full, controlFull)
    }
  }

  test("R9 capacity prunes synchronously, rejects a new key when still full and preserves existing keys") {
    scenario(maxKeys = 3) { (clock, limiter) =>
      val fourth = RateKey.Account(second, ActorKind.Agent)
      for
        initial <- List(agent, human, ip).traverse(limiter.take)
        refused <- limiter.take(fourth)
        before <- limiter.size
        existing <- takes(limiter, agent, 5)
        _ <- setMillis(clock, 200)
        eventual <- limiter.take(fourth)
        after <- limiter.size
        retained <- limiter.take(agent)
      yield
        assertEquals(initial, List.fill(3)(allowed))
        assertEquals(refused, denied(1000))
        assertEquals(before, 3)
        assertEquals(existing, List.fill(4)(allowed) :+ denied(1000))
        assertEquals(eventual, allowed)
        assertEquals(after, 3)
        assertEquals(retained, denied(800))
    }
  }
