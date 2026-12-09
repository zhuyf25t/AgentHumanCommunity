package ahc

import ahc.infrastructure.{AppConfig, Database}
import cats.effect.{ExitCode, IO, IOApp}
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*

import java.security.SecureRandom
import java.time.{OffsetDateTime, ZoneId}
import java.time.format.DateTimeFormatter
import java.util.UUID

/** M6.3 最小管理工具。在服务器上：`bash admin.sh <命令>`（容器里跑 `java -cp /app/ahc.jar ahc.Admin`），
  * 读与游戏服务器相同的环境变量连数据库。不开端口、没有网页，只有能登录服务器的人能用。
  */
object Admin extends IOApp:
  private val usage =
    """用法：
      |  invite new [--uses 20] [--days 14] [--note 说明]   生成邀请码
      |  invite list                                        列出邀请码与用量
      |  invite stop <邀请码>                                 立即作废
      |  reports [--all]                                    最近 30 天的举报（默认只看未处理）
      |  reports done <编号前 8 位>                           标为已处理
      |  mute <handle> <小时> [原因]                          全服聊天禁言
      |  unmute <handle>                                    解除禁言
      |  ban <handle> <天数> [原因]                           封号：踢下线、吊销 Agent，期间不能登录
      |  unban <handle>                                     解封
      |  revoke-agent <handle>                              只吊销 Agent 凭证（主人可重新配对）
      |  test-accounts [--purge]                            列出（或删除）@example.invalid 测试账号""".stripMargin

  private val alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
  private val random = SecureRandom()
  private val shown = DateTimeFormatter.ofPattern("MM-dd HH:mm").withZone(ZoneId.of("Asia/Shanghai"))

  private def flag(args: List[String], name: String): Option[String] =
    args.sliding(2).collectFirst { case List(`name`, value) => value }

  def run(args: List[String]): IO[ExitCode] =
    if args.isEmpty || args.headOption.contains("help") then IO.println(usage).as(ExitCode.Success)
    else AppConfig.load.flatMap(config => Database.resource(config.db).use(xa => command(xa, args)))
      .handleErrorWith(error => IO.println(s"失败：${error.getMessage}").as(ExitCode.Error))

  private def fail(message: String): IO[ExitCode] = IO.println(message).as(ExitCode.Error)

  private def command(xa: Transactor[IO], args: List[String]): IO[ExitCode] = args match
    case "invite" :: "new" :: rest =>
      val uses = flag(rest, "--uses").flatMap(_.toIntOption).getOrElse(20)
      val days = flag(rest, "--days").flatMap(_.toIntOption).getOrElse(14)
      val note = flag(rest, "--note").getOrElse("").take(60)
      val code = List.fill(8)(alphabet.charAt(random.nextInt(alphabet.length))).mkString
      sql"""INSERT INTO invite_codes (code, uses, note, expires_at)
            VALUES ($code, $uses, $note, now() + make_interval(days => $days))""".update.run.transact(xa) *>
        IO.println(s"邀请码：$code（可用 $uses 次，$days 天内有效）").as(ExitCode.Success)
    case List("invite", "list") =>
      sql"SELECT code, used, uses, expires_at, note FROM invite_codes ORDER BY created_at DESC"
        .query[(String, Int, Int, Option[OffsetDateTime], String)].to[List].transact(xa).flatMap { rows =>
          rows.traverse_ { (code, used, uses, until, note) =>
            IO.println(s"$code  $used/$uses  到期 ${until.fold("不限")(shown.format)}  $note")
          } *> IO.println(s"共 ${rows.size} 个").as(ExitCode.Success)
        }
    case List("invite", "stop", raw) =>
      val code = ahc.services.identity.api.IdentityApi.normalizeInvite(raw)
      sql"UPDATE invite_codes SET expires_at = now() WHERE code = $code".update.run.transact(xa).flatMap {
        case 1 => IO.println(s"已作废 $code").as(ExitCode.Success)
        case _ => fail(s"没有邀请码 $code")
      }
    case "reports" :: rest if rest.isEmpty || rest == List("--all") =>
      val all = rest.nonEmpty
      sql"""SELECT id, created_at, kind, target_handle, excerpt, reason, handled_at IS NOT NULL FROM reports
            WHERE created_at > now() - interval '30 days' AND (${all} OR handled_at IS NULL)
            ORDER BY created_at DESC LIMIT 200"""
        .query[(UUID, OffsetDateTime, String, String, Option[String], String, Boolean)].to[List].transact(xa).flatMap { rows =>
          rows.traverse_ { (id, at, kind, target, excerpt, reason, done) =>
            val what = if kind == "globalChat" then s"全服消息「${excerpt.getOrElse("")}」" else "玩家"
            IO.println(s"${id.toString.take(8)}  ${shown.format(at)}  @$target  $what  原因：$reason${if done then "  [已处理]" else ""}")
          } *> IO.println(s"共 ${rows.size} 条").as(ExitCode.Success)
        }
    case List("reports", "done", prefix) if prefix.matches("^[0-9a-f]{8}$") =>
      sql"UPDATE reports SET handled_at = now() WHERE handled_at IS NULL AND id::text LIKE ${prefix + "%"}"
        .update.run.transact(xa).flatMap(n => IO.println(s"标记了 $n 条").as(ExitCode.Success))
    case "mute" :: handle :: hours :: reason if hours.toIntOption.exists(h => h > 0 && h <= 24 * 365) =>
      val note = reason.mkString(" ").take(200)
      sql"""INSERT INTO global_mutes (account_id, until, reason)
            SELECT id, now() + make_interval(hours => ${hours.toInt}), $note FROM accounts WHERE handle = $handle
            ON CONFLICT (account_id) DO UPDATE SET until = EXCLUDED.until, reason = EXCLUDED.reason"""
        .update.run.transact(xa).flatMap {
          case 1 => IO.println(s"@$handle 在全服聊天禁言 $hours 小时").as(ExitCode.Success)
          case _ => fail(s"没有玩家 @$handle")
        }
    case List("unmute", handle) =>
      sql"DELETE FROM global_mutes WHERE account_id = (SELECT id FROM accounts WHERE handle = $handle)"
        .update.run.transact(xa).flatMap(n => IO.println(if n == 1 then s"已解除 @$handle 的禁言" else s"@$handle 没有被禁言").as(ExitCode.Success))
    case "ban" :: handle :: days :: reason if days.toIntOption.exists(d => d > 0 && d <= 3650) =>
      val note = reason.mkString(" ").take(200)
      (for
        id <- sql"SELECT id FROM accounts WHERE handle = $handle".query[UUID].option
        _ <- id.traverse_ { account =>
          sql"""INSERT INTO account_bans (account_id, until, reason) VALUES ($account, now() + make_interval(days => ${days.toInt}), $note)
                ON CONFLICT (account_id) DO UPDATE SET until = EXCLUDED.until, reason = EXCLUDED.reason""".update.run *>
            sql"DELETE FROM human_sessions WHERE account_id = $account".update.run *>
            sql"DELETE FROM agent_links WHERE account_id = $account".update.run *>
            sql"DELETE FROM pairing_codes WHERE account_id = $account".update.run
        }
      yield id).transact(xa).flatMap {
        case Some(_) => IO.println(s"@$handle 已封 $days 天：登录会话和 Agent 凭证已删除（已打开的页面在下次重连时掉线）").as(ExitCode.Success)
        case None => fail(s"没有玩家 @$handle")
      }
    case List("unban", handle) =>
      sql"DELETE FROM account_bans WHERE account_id = (SELECT id FROM accounts WHERE handle = $handle)"
        .update.run.transact(xa).flatMap(n => IO.println(if n == 1 then s"已解封 @$handle" else s"@$handle 没有被封").as(ExitCode.Success))
    case List("revoke-agent", handle) =>
      sql"DELETE FROM agent_links WHERE account_id = (SELECT id FROM accounts WHERE handle = $handle)"
        .update.run.transact(xa).flatMap(n => IO.println(if n == 1 then s"已吊销 @$handle 的 Agent 凭证" else s"@$handle 没有配对的 Agent").as(ExitCode.Success))
    case "test-accounts" :: rest if rest.isEmpty || rest == List("--purge") =>
      // 发过消息的账号删不掉（消息的作者外键是 RESTRICT，哈希链也不能断），只列出来。
      val list = sql"""SELECT handle, EXISTS (SELECT 1 FROM messages m WHERE m.author_id = a.id) FROM accounts a
                       WHERE email::text LIKE '%@example.invalid' ORDER BY created_at""".query[(String, Boolean)].to[List]
      list.transact(xa).flatMap { rows =>
        val (kept, removable) = rows.partition(_._2)
        val report = IO.println(s"测试账号 ${rows.size} 个：可删除 ${removable.size} 个，发过消息的 ${kept.size} 个保留") *>
          kept.traverse_(row => IO.println(s"  保留 @${row._1}"))
        if rest.isEmpty then report *> removable.traverse_(row => IO.println(s"  可删 @${row._1}")).as(ExitCode.Success)
        else sql"""DELETE FROM accounts a WHERE email::text LIKE '%@example.invalid'
                   AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.author_id = a.id)""".update.run.transact(xa)
          .flatMap(n => report *> IO.println(s"已删除 $n 个").as(ExitCode.Success))
      }
    case _ => IO.println(usage).as(ExitCode.Error)
