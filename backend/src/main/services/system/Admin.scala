package services.system

import cats.effect.{ExitCode, IO}
import cats.syntax.all.*
import java.nio.file.Path
import java.time.{Instant, ZoneId as TimeZone}
import java.time.format.DateTimeFormatter
import scala.util.Try
import services.community.api.{ListReportsMessage, MarkReportHandledMessage, MuteGlobalMessage, UnmuteGlobalMessage}
import services.community.objects.{Report, ReportId}
import services.identity.api.{BanAccountMessage, CreateInviteCodeMessage, ListInviteCodesMessage,
  RevokeAgentByHandleMessage, StopInviteCodeMessage, UnbanAccountMessage}
import services.identity.objects.{Handle, InviteCode, InviteCodeRecord}
import services.system.api.{APIMessage, Transactions}
import services.system.objects.{AppConfig, CommandError, ConflictReason, Timestamp}
import services.system.utils.{Database, LocalChannel, LocalCommand}

object Admin extends ProcessApp:
  private val usage =
    """invite new [uses [days [note]]] | invite list | invite stop CODE
      |reports [--all] | reports done PREFIX
      |mute HANDLE HOURS [reason] | unmute HANDLE | ban HANDLE DAYS [reason] | unban HANDLE
      |revoke-agent HANDLE | skin grant|revoke HANDLE SKIN | zone close|open ZONE | assets reload""".stripMargin

  private val shanghai = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss").withZone(TimeZone.of("Asia/Shanghai"))
  private def time(value: Timestamp): String = shanghai.format(Instant.parse(value.iso))

  private[system] def escape(raw: String): String =
    val cleaned = new java.lang.StringBuilder()
    raw.codePoints().forEach { cp =>
      if Character.isISOControl(cp) || Character.getType(cp) == Character.FORMAT ||
          cp == 0x2028 || cp == 0x2029 then cleaned.append(f"\\u{$cp%04x}")
      else cleaned.appendCodePoint(cp)
      ()
    }
    cleaned.toString

  private def report(item: Report): String =
    val id = ReportId.compact(item.id)
    val status = item.handledAt.fold("待处理")(at => "处理于 " + time(at))
    val kind = item.excerpt.fold("player")(text => s"globalChat ${escape(text.toString)}")
    s"${time(item.createdAt)} $id [${id.take(8)}] ${item.handle} $kind ${escape(item.reason)} $status"

  private def invite(item: InviteCodeRecord): String =
    val deadline = item.expiresAt.fold("不限期")(time)
    s"${item.code.value} ${item.used}/${item.uses} $deadline ${escape(item.note)}"

  private def fail(text: String): IO[ExitCode] = IO.println(text).as(ExitCode.Error)
  private def ok(text: String): IO[ExitCode] = IO.blocking {
    Option(System.console()) match
      case Some(terminal) =>
        terminal.writer().println(text)
        terminal.flush()
      case None => System.out.println(text)
    ExitCode.Success
  }

  private def rejection(error: CommandError): String = error match
    case CommandError.Conflict(ConflictReason.AmbiguousReport) => "举报编号有歧义，请改用完整编号。"
    case CommandError.Invalid(field, _) => s"参数错误 ${escape(field)}"
    case CommandError.NotFound(what) => s"未找到 ${escape(what)}"
    case other => other.productPrefix

  private type Action = Transactions => IO[ExitCode]
  private def execute[A](msg: APIMessage[Either[CommandError, A]])(show: A => String): Action =
    tx => tx.run(msg).flatMap {
      case Left(error) => fail(rejection(error))
      case Right(value) => ok(show(value))
    }

  private def number(raw: String): Either[String, Int] =
    raw.toIntOption.filter(_ > 0).toRight("请填写正整数")

  private def databaseAction(args: List[String]): Either[String, Action] = args match
    case "invite" :: "new" :: params =>
      for
        uses <- number(params.headOption.getOrElse("20"))
        days <- number(params.lift(1).getOrElse("14"))
      yield execute(CreateInviteCodeMessage(uses, days, params.drop(2).mkString(" ")))(
        code => s"${code.value} $uses 次 $days 天")
    case List("invite", "list") =>
      Right(execute(ListInviteCodesMessage())(_.map(invite).mkString("\n")))
    case List("invite", "stop", raw) =>
      InviteCode.parse(raw).map(code => execute(StopInviteCodeMessage(code))(_ => "Stopped"))
    case List("reports") | List("reports", "--all") =>
      Right(execute(ListReportsMessage(args.contains("--all")))(_.map(report).mkString("\n")))
    case List("reports", "done", prefix) =>
      Right(execute(MarkReportHandledMessage(prefix))(_ => "Handled"))
    case "mute" :: name :: raw :: reason =>
      for
        handle <- Handle.parse(name)
        hours <- number(raw)
      yield execute(MuteGlobalMessage(handle, hours, reason.mkString(" ")))(at => "禁言至 " + time(at))
    case List("unmute", name) =>
      Handle.parse(name).map(handle => execute(UnmuteGlobalMessage(handle))(removed => s"removed=$removed"))
    case "ban" :: name :: raw :: reason =>
      for
        handle <- Handle.parse(name)
        days <- number(raw)
      yield execute(BanAccountMessage(handle, days, reason.mkString(" ")))(_ => "Banned")
    case List("unban", name) =>
      Handle.parse(name).map(handle => execute(UnbanAccountMessage(handle))(_ => "Unbanned"))
    case List("revoke-agent", name) =>
      Handle.parse(name).map(handle => execute(RevokeAgentByHandleMessage(handle))(revoked => s"revoked=$revoked"))
    case _ => Left(usage)

  private def sensitive(args: List[String]): Boolean = args match
    case "invite" :: "new" :: _ | List("invite", "list") | List("reports") | List("reports", "--all") => true
    case _ => false

  private def dispatch(args: List[String]): IO[ExitCode] =
    args match
      case ("zone" | "assets" | "skin") :: _ =>
        val parsed = for
          command <- LocalCommand.parse(args)
          root <- sys.env.get("AHC_ASSET_ROOT").flatMap(raw => Try(Path.of(raw)).toOption)
            .filter(_.isAbsolute).toRight("请设置外置资源目录 AHC_ASSET_ROOT")
        yield (root, command)
        parsed match
          case Left(error) => fail(error)
          case Right((root, command)) => LocalChannel.submit(root, command).flatMap(_.fold(fail, ok))
      case _ =>
        databaseAction(args) match
          case Left(error) => fail(error)
          case Right(_) if sensitive(args) && System.console() == null =>
            fail("请从受限的交互终端运行，避免将敏感数据写入日志。")
          case Right(action) =>
            AppConfig.parse(sys.env) match
              case Left(error) => fail(error)
              case Right(config) => Database.resource(config.db).flatMap(Transactions.resource).use(action)

  def run(args: List[String]): IO[ExitCode] =
    IO.defer(dispatch(args)).handleErrorWith { error =>
      fail(s"管理操作未确认，请核对实例状态与本机账号权限 (${error.getClass.getSimpleName})")
    }
