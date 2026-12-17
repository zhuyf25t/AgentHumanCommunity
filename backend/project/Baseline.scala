import sbt._
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.Files

/** Check the release snapshot against the DDL owned by each table. */
object Baseline {
  private val order = Vector(
    "accounts", "invite_codes", "conversations", "human_sessions", "agent_links",
    "pairing_codes", "account_bans", "player_cards", "skin_grants", "avatars",
    "friendships", "blocks", "invitations", "missed_requests", "social_invite_receipts",
    "circles", "messages", "conversation_reads", "conversation_clears", "agent_settings",
    "card_proposals", "reports", "global_mutes", "map_invisible", "circle_members",
    "circle_arrivals", "groups", "group_members"
  )

  private val literal =
    ("(?ms)^\\h*private\\s+val\\s+initializeSql\\s*(?::\\s*String\\s*)?=\\s*" +
      "\"\"\"((?:(?!\"\"\").)*)\"\"\"(\\.stripMargin)?(?:\\.trim)?\\h*$").r
  private val create = """(?i)\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_]+)\s*\(""".r
  private val dependency = """(?i)\bREFERENCES\s+([a-z_]+)\b""".r

  private def location(base: File): File =
    base / "src" / "main" / "resources" / "V1__baseline.sql"

  private def build(base: File): String = {
    val files = (base / "src" / "main" / "services" ** "*TableInitializer.scala").get
    val definitions = files.map { file =>
      val source = IO.read(file, UTF_8).replace("\r\n", "\n")
      val literals = literal.findAllMatchIn(source).toList
      require(literals.length == 1, s"Expected one fixed initializeSql literal in $file")
      val block = literals.head
      val sql = (if (block.group(2) == null) block.group(1) else block.group(1).stripMargin).trim
      val names = create.findAllMatchIn(sql).map(_.group(1)).toList
      require(names.size == 1 && order.contains(names.head), s"Unexpected table in $file")
      require(sql.endsWith(";"), s"Missing SQL terminator in $file")
      names.head -> sql
    }
    val byName = definitions.toMap
    require(byName.size == definitions.size, "Duplicate table initialization")
    val missing = order.filterNot(byName.contains)
    require(missing.isEmpty, s"Missing initializers: " + missing.mkString(", "))
    order.zipWithIndex.map { case (name, index) =>
      val sql = byName(name)
      dependency.findAllMatchIn(sql).foreach { m =>
        require(order.take(index).contains(m.group(1)), s"$name references ${m.group(1)} before its definition")
      }
      s"-- ${index + 1} / $name\n$sql"
    }.mkString("", "\n\n", "\n")
  }

  def verify(base: File): Unit = {
    val expected = build(base).getBytes(UTF_8)
    require(java.util.Arrays.equals(Files.readAllBytes(location(base).toPath), expected),
      "V1__baseline.sql differs from the table initializers. Use an incremental migration after release.")
  }

  /** Explicitly invoked while preparing the first release. Never run on startup. */
  def write(base: File): Unit = {
    val content = build(base)
    IO.write(location(base), content, UTF_8)
  }
}
