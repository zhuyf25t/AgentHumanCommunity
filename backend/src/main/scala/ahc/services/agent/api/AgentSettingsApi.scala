package ahc.services.agent.api

import ahc.services.agent.objects.{AgentSettings, StoredAgentSettings}
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{IO, Ref}
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.parser.decode
import io.circe.syntax.*

import java.time.OffsetDateTime

/** Agent 权利的存取（M6.1）。写只给人类会话（路由层用 humanOnly），读人和 Agent 都可以。 */
trait AgentSettingsApi:
  def get(actor: Actor): IO[Either[CommandError, StoredAgentSettings]]
  def put(actor: Actor, settings: AgentSettings): IO[Either[CommandError, StoredAgentSettings]]

object AgentSettingsApi:
  private def checked(settings: AgentSettings): Either[CommandError, AgentSettings] =
    settings.validated.left.map(reason => CommandError.Invalid("customStyle", reason))

  private val missing: CommandError = CommandError.NotFound("agentSettings")

  def live(xa: Transactor[IO]): AgentSettingsApi = new AgentSettingsApi:
    private given Get[Timestamp] = Get[OffsetDateTime].map(at => Timestamp.fromInstant(at.toInstant))

    def get(actor: Actor): IO[Either[CommandError, StoredAgentSettings]] =
      sql"SELECT settings::text, updated_at FROM agent_settings WHERE account_id = ${actor.account.id.value}"
        .query[(String, Timestamp)].option.transact(xa).flatMap {
          case None => IO.pure(Left(missing))
          case Some((json, at)) =>
            IO.fromEither(decode[AgentSettings](json)).map(s => Right(StoredAgentSettings(s, at)))
        }

    def put(actor: Actor, settings: AgentSettings): IO[Either[CommandError, StoredAgentSettings]] =
      checked(settings) match
        case Left(error) => IO.pure(Left(error))
        case Right(clean) =>
          val json = clean.asJson.noSpaces
          sql"""INSERT INTO agent_settings (account_id, settings, updated_at)
                VALUES (${actor.account.id.value}, $json::jsonb, date_trunc('milliseconds', now()))
                ON CONFLICT (account_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = EXCLUDED.updated_at
                RETURNING updated_at""".query[Timestamp].unique.transact(xa)
            .map(at => Right(StoredAgentSettings(clean, at)))

  /** 没接线时（旧测试夹具）：读写都回 NotFound。 */
  val unavailable: AgentSettingsApi = new AgentSettingsApi:
    def get(actor: Actor): IO[Either[CommandError, StoredAgentSettings]] = IO.pure(Left(missing))
    def put(actor: Actor, settings: AgentSettings): IO[Either[CommandError, StoredAgentSettings]] = IO.pure(Left(missing))

  /** 测试与无数据库场景用的内存版。 */
  def inMemory(clock: IO[Timestamp] = Timestamp.now): IO[AgentSettingsApi] =
    Ref.of[IO, Map[AccountId, StoredAgentSettings]](Map.empty).map { state =>
      new AgentSettingsApi:
        def get(actor: Actor): IO[Either[CommandError, StoredAgentSettings]] =
          state.get.map(_.get(actor.account.id).toRight(missing))
        def put(actor: Actor, settings: AgentSettings): IO[Either[CommandError, StoredAgentSettings]] =
          checked(settings) match
            case Left(error) => IO.pure(Left(error))
            case Right(clean) =>
              clock.flatMap { at =>
                val stored = StoredAgentSettings(clean, at)
                state.update(_.updated(actor.account.id, stored)).as(Right(stored))
              }
    }
