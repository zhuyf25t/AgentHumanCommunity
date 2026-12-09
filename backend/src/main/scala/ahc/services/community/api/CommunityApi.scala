package ahc.services.community.api

import ahc.services.community.objects.*
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.Tile
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{IO, Ref}
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*

import java.time.{OffsetDateTime, ZoneOffset}
import java.util.UUID

/** M6.3 社区：全服聊天（只给人类、只在内存）、举报、地图上的人群与隐身。 */
trait CommunityApi:
  def info: CommunityInfo
  def chat(actor: Actor, after: Option[Long]): IO[GlobalChatPage]
  def say(actor: Actor, request: GlobalSay): IO[Either[CommandError, GlobalLine]]
  def report(actor: Actor, request: ReportRequest): IO[Either[CommandError, Unit]]
  def crowds(actor: Actor): IO[CrowdMap]
  def setVisibility(actor: Actor, request: Visibility): IO[Visibility]

object CommunityApi:
  import Community.*

  /** 举报保留 30 天（Main 每小时调用一次）。 */
  def pruneReports(xa: Transactor[IO]): IO[Int] =
    sql"DELETE FROM reports WHERE created_at < now() - make_interval(days => $reportKeepDays)".update.run.transact(xa)

  /** 规范化一条全服消息：换行与制表变空格，去掉其他控制字符，去首尾空白；1–200 字。 */
  private[community] def clean(raw: String): Either[CommandError, String] =
    val text = raw.map(c => if c == '\n' || c == '\r' || c == '\t' then ' ' else c)
      .filterNot(c => Character.isISOControl(c) || c == '‮' || c == '‭').strip
    val length = text.codePointCount(0, text.length)
    Either.cond(length >= 1 && length <= textLimit, text, CommandError.Invalid("text", s"请写 1–$textLimit 字"))

  private final case class Ring(next: Long, lines: Vector[GlobalLine]):
    def prune(now: Timestamp): Ring =
      val cutoff = now.plusSeconds(-keepSeconds)
      copy(lines = lines.filterNot(_.at.isBefore(cutoff)).takeRight(keepLines))

  def live(xa: Transactor[IO], world: WorldApi, inviteRequired: Boolean,
      clock: IO[Timestamp] = Timestamp.now): IO[CommunityApi] =
    for
      ring <- Ref.of[IO, Ring](Ring(1L, Vector.empty))
      sends <- Ref.of[IO, Map[AccountId, List[Long]]](Map.empty)
      created <- Ref.of[IO, Map[AccountId, Timestamp]](Map.empty)
      hidden <- sql"SELECT account_id FROM map_invisible".query[UUID].to[List].transact(xa)
      invisible <- Ref.of[IO, Set[AccountId]](hidden.map(AccountId(_)).toSet)
      map <- world.info.map(_.map)
    yield new CommunityApi:
      private given Get[Timestamp] = Get[OffsetDateTime].map(at => Timestamp.fromInstant(at.toInstant))
      private def at(t: Timestamp): OffsetDateTime = t.instant.atOffset(ZoneOffset.UTC)

      val info: CommunityInfo = CommunityInfo(inviteRequired)

      private def createdAt(id: AccountId): IO[Timestamp] = created.get.map(_.get(id)).flatMap {
        case Some(t) => IO.pure(t)
        case None => sql"SELECT created_at FROM accounts WHERE id = ${id.value}".query[Timestamp].unique.transact(xa)
          .flatTap(t => created.update(_.updated(id, t)))
      }

      private def mutedUntil(id: AccountId, now: Timestamp): IO[Option[Timestamp]] =
        sql"SELECT until FROM global_mutes WHERE account_id = ${id.value} AND until > ${at(now)}"
          .query[Timestamp].option.transact(xa)

      /** 新账号满 10 分钟、禁言到期，两者取晚的那个；已经能说话时为空。 */
      private def speakAt(id: AccountId, now: Timestamp): IO[(Option[Timestamp], Boolean)] =
        (createdAt(id), mutedUntil(id, now)).mapN { (born, mute) =>
          val grown = born.plusSeconds(newAccountSeconds)
          val waits = (Option.when(now.isBefore(grown))(grown).toList ++ mute.toList)
          (waits.maxOption, mute.nonEmpty)
        }

      def chat(actor: Actor, after: Option[Long]): IO[GlobalChatPage] =
        for
          now <- clock
          current <- ring.updateAndGet(_.prune(now))
          gate <- speakAt(actor.account.id, now)
        yield GlobalChatPage(current.lines.filter(line => after.forall(line.seq > _)).toList, gate._1, gate._2)

      def say(actor: Actor, request: GlobalSay): IO[Either[CommandError, GlobalLine]] =
        clean(request.text) match
          case Left(error) => IO.pure(Left(error))
          case Right(text) =>
            clock.flatMap { now =>
              speakAt(actor.account.id, now).flatMap {
                case (_, true) => IO.pure(Left(CommandError.Forbidden("muted")))
                case (Some(_), false) => IO.pure(Left(CommandError.Forbidden("newAccount")))
                case (None, false) =>
                  val ms = now.instant.toEpochMilli
                  sends.modify { all =>
                    val mine = all.getOrElse(actor.account.id, Nil).filter(_ > ms - 60000L)
                    val wait = mine.headOption.filter(_ > ms - minGapMs).map(last => last + minGapMs - ms)
                      .orElse(Option.when(mine.size >= perMinute)(mine.min + 60000L - ms))
                    wait match
                      case Some(retry) => (all.updated(actor.account.id, mine), Some(math.max(1L, retry)))
                      case None => (all.updated(actor.account.id, ms :: mine), None)
                  }.flatMap {
                    case Some(retry) => IO.pure(Left(CommandError.RateLimited(retry)))
                    case None => ring.modify { r =>
                      val line = GlobalLine(r.next, actor.account.id, actor.account.handle, text, now)
                      (r.copy(next = r.next + 1, lines = r.lines :+ line).prune(now), line)
                    }.map(Right(_))
                  }
              }
            }

      def report(actor: Actor, request: ReportRequest): IO[Either[CommandError, Unit]] =
        val reason = request.reason.strip
        val reasonOk = reason.nonEmpty && reason.codePointCount(0, reason.length) <= reasonLimit
        val target: IO[Either[CommandError, (AccountId, Handle, String, Option[String])]] = (request.seq, request.account) match
          case (Some(seq), None) => ring.get.map(_.lines.find(_.seq == seq) match
            case Some(line) => Right((line.from, line.handle, "globalChat", Some(line.text)))
            case None => Left(CommandError.NotFound("line")))
          case (None, Some(account)) =>
            sql"SELECT handle FROM accounts WHERE id = ${account.value}".query[String].option.transact(xa).map {
              case Some(handle) => Handle.parse(handle).leftMap(_ => CommandError.NotFound("account"))
                .map(h => (account, h, "player", None))
              case None => Left(CommandError.NotFound("account"))
            }
          case _ => IO.pure(Left(CommandError.Invalid("target", "请指明举报哪条消息（seq）或哪个玩家（account），二选一")))
        if !reasonOk then IO.pure(Left(CommandError.Invalid("reason", s"请用 1–$reasonLimit 字写明原因")))
        else target.flatMap {
          case Left(error) => IO.pure(Left(error))
          case Right((who, _, _, _)) if who == actor.account.id =>
            IO.pure(Left(CommandError.Invalid("target", "不能举报自己")))
          case Right((who, handle, kind, excerpt)) => clock.flatMap { now =>
            val me = actor.account.id.value
            val since = at(now.plusSeconds(-86400))
            (for
              _ <- sql"SELECT id FROM accounts WHERE id = $me FOR UPDATE".query[UUID].unique
              count <- sql"SELECT count(*) FROM reports WHERE reporter_id = $me AND created_at > $since".query[Int].unique
              saved <- if count >= reportsPerDay then FC.pure(false)
                else sql"""INSERT INTO reports (id, reporter_id, target_id, target_handle, kind, excerpt, reason, created_at)
                           VALUES (${UUID.randomUUID()}, $me, ${who.value}, ${handle.value}, $kind, $excerpt, $reason, ${at(now)})"""
                  .update.run.as(true)
            yield saved).transact(xa).map(saved => Either.cond(saved, (), CommandError.Conflict("reportDailyLimit")))
          }
        }

      def crowds(actor: Actor): IO[CrowdMap] =
        (world.avatars, invisible.get).mapN { (avatars, hiddenSet) =>
          val shown = avatars.filter(a => a.accountId != actor.account.id && !hiddenSet.contains(a.accountId))
          val groups = shown.groupBy(a => (a.tile.x / crowdCell, a.tile.y / crowdCell)).toList.map { case ((cx, cy), members) =>
            val center =
              if members.size == 1 then Tile(math.min(cx * crowdCell + crowdCell / 2, map.width - 1),
                math.min(cy * crowdCell + crowdCell / 2, map.height - 1))
              else Tile(math.round(members.map(_.tile.x).sum.toDouble / members.size).toInt,
                math.round(members.map(_.tile.y).sum.toDouble / members.size).toInt)
            Crowd(center, members.size)
          }
          CrowdMap(groups.sortBy(c => (-c.count, c.center.x, c.center.y)).take(50), hiddenSet.contains(actor.account.id))
        }

      def setVisibility(actor: Actor, request: Visibility): IO[Visibility] =
        val id = actor.account.id
        val write =
          if request.invisible then sql"INSERT INTO map_invisible (account_id) VALUES (${id.value}) ON CONFLICT DO NOTHING".update.run
          else sql"DELETE FROM map_invisible WHERE account_id = ${id.value}".update.run
        write.transact(xa) *> invisible.update(set => if request.invisible then set + id else set - id).as(request)

  /** 没接线时（旧测试夹具）。 */
  val unavailable: CommunityApi = new CommunityApi:
    private val missing = CommandError.NotFound("community")
    val info = CommunityInfo(false)
    def chat(actor: Actor, after: Option[Long]) = IO.pure(GlobalChatPage(Nil, None, false))
    def say(actor: Actor, request: GlobalSay) = IO.pure(Left(missing))
    def report(actor: Actor, request: ReportRequest) = IO.pure(Left(missing))
    def crowds(actor: Actor) = IO.pure(CrowdMap(Nil, false))
    def setVisibility(actor: Actor, request: Visibility) = IO.pure(request)
