package ahc.services.agent.api

import ahc.services.agent.objects.{NearbyPlayer, Observation, ViewRender}
import ahc.services.chat.api.ChatApi
import ahc.services.chat.objects.{Author, ChatEvent}
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{EventBus, Gateway}
import ahc.services.realtime.objects.Event
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.SocialEvent
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.{GameRules, LoadedMap, WorldEvent}
import ahc.services.world.objects.WorldTypes.EncounterSeq
import ahc.shared.CommandError
import cats.data.EitherT
import cats.effect.{IO, Ref, Resource}
import cats.syntax.all.*
import fs2.Stream

import scala.concurrent.duration.*

trait AgentApi: // [FROZEN]
  /** 调用方已保证：actor.via == Agent 且闸门开放。wait 与 ack 已校验。 */
  def observe(actor: Actor, waitSec: Int, ack: Option[EncounterSeq]): IO[Either[CommandError, Observation]]

object AgentApi:
  val observeTick: FiniteDuration = 200.millis // [FROZEN]

  private val notInWorld: CommandError = CommandError.Conflict("notInWorld")

  def live(map: LoadedMap, world: WorldApi, social: SocialApi, chat: ChatApi, profile: ProfileApi,
           gateway: Gateway, bus: EventBus): IO[AgentApi] = // [FROZEN]
    for
      info <- world.info
      pending <- Ref.of[IO, Set[AccountId]](Set.empty)
    yield new Live(map, info.rules, world, social, chat, profile, gateway, bus, pending)

  val unavailable: AgentApi = new AgentApi:
    def observe(actor: Actor, waitSec: Int, ack: Option[EncounterSeq]): IO[Either[CommandError, Observation]] =
      IO.pure(Left(notInWorld))

  private final class Live(map: LoadedMap, rules: GameRules, world: WorldApi, social: SocialApi, chat: ChatApi,
                           profile: ProfileApi, gateway: Gateway, bus: EventBus, pending: Ref[IO, Set[AccountId]])
      extends AgentApi:

    def observe(actor: Actor, waitSec: Int, ack: Option[EncounterSeq]): IO[Either[CommandError, Observation]] =
      val me = actor.account.id
      val acquire = pending.modify { current =>
        if current.contains(me) then (current, false)
        else (current + me, true)
      }
      Resource.make(acquire)(acquired => pending.update(_ - me).whenA(acquired)).use {
        case false => IO.pure(Left(CommandError.Conflict("observePending")))
        case true =>
          ack.traverse_(seq => world.encounters(me, Some(seq))) *>
            waitForChange(me, waitSec).whenA(waitSec > 0) *>
            gateway.gate(me).flatMap { gate =>
              if gate.blockers.nonEmpty then IO.pure(Left(CommandError.Paused(gate.blockers)))
              else snapshot(actor)
            }
      }

    private def waitForChange(me: AccountId, waitSec: Int): IO[Unit] =
      // 获取订阅时即开始缓冲事件，覆盖读取基线到启动等待之间的窗口。
      bus.subscribe(me).use { events =>
        val relevant = events.filter(isRelevant(me, _)).take(1).compile.last.flatMap {
          case Some(_) => IO.unit
          case None    => IO.never[Unit]
        }
        for
          seen0 <- visibleAccounts(me)
          enc0 <- maxEncounter(me)
          tick = Stream.awakeEvery[IO](observeTick).evalMap(_ => hasChange(me, seen0, enc0))
            .filter(identity).take(1).compile.drain
          _ <- IO.race(relevant, tick).void.timeoutTo(waitSec.seconds, IO.unit)
        yield ()
      }

    private def isRelevant(me: AccountId, event: Event): Boolean = event match
      case Event.Social(SocialEvent.InvitationSent(invitation)) => invitation.to == me
      case Event.Chat(ChatEvent.Posted(message, audience)) =>
        audience.contains(me) && (message.author match
          case Author.Player(author, _) => author != me
          case Author.System            => true)
      case Event.World(WorldEvent.GateChanged(account, gate)) => account == me && gate.blockers.nonEmpty
      case _ => false

    private def hasChange(me: AccountId, seen0: Set[AccountId], enc0: Long): IO[Boolean] =
      gateway.gate(me).flatMap { gate =>
        if gate.blockers.nonEmpty then IO.pure(true)
        else visibleAccounts(me).flatMap { seen =>
          if seen.exists(account => !seen0.contains(account)) then IO.pure(true)
          else maxEncounter(me).map(_ > enc0)
        }
      }

    private def visibleAccounts(me: AccountId): IO[Set[AccountId]] =
      world.avatars.map { avatars =>
        avatars.find(_.accountId == me).fold(Set.empty[AccountId]) { self =>
          val visible = world.visible(self.tile)
          avatars.iterator
            .filter(avatar => avatar.accountId != me && visible(avatar.tile))
            .map(_.accountId)
            .toSet
        }
      }

    private def maxEncounter(me: AccountId): IO[Long] =
      world.encounters(me, None).map(_.iterator.map(_.seq.value).maxOption.getOrElse(0L))

    private def snapshot(actor: Actor): IO[Either[CommandError, Observation]] =
      val me = actor.account.id
      (for
        self <- EitherT.fromOptionF(world.selfStatus(me), notInWorld)
        others <- EitherT.liftF(world.avatars.map(_.filterNot(_.accountId == me)))
        pos = self.avatar.tile
        visible = world.visible(pos)
        players <- EitherT.liftF(others.filter(avatar => visible(avatar.tile)).traverse { avatar =>
          profile.cardOf(avatar.accountId).map { result =>
            result.toOption.map(card => NearbyPlayer(card, avatar, pos.distanceTo(avatar.tile)))
          }
        })
        circles <- EitherT(social.nearbyCircles(actor).map {
          case Left(`notInWorld`) => Right(Nil)
          case result           => result
        })
        relations <- EitherT.liftF(social.relations(actor))
        inbox <- EitherT.liftF(chat.inbox(actor))
        encounters <- EitherT.liftF(world.encounters(me, None))
      yield Observation(
        self,
        ViewRender.render(map.grid, pos, others, circles, rules),
        players.flatten.sortBy(player => (player.distance, player.avatar.accountId.value.toString)),
        circles,
        relations.incoming,
        inbox,
        encounters.sortBy(_.seq)
      )).value
