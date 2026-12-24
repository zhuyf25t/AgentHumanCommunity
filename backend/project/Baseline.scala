import sbt._
import java.nio.charset.StandardCharsets.UTF_8
import java.security.MessageDigest

/** Check the release snapshot against the DDL owned by each table. */
object Baseline {
  private val order = Vector(
    "accounts", "conversations", "human_sessions", "agent_links",
    "pairing_codes", "account_bans", "player_cards", "avatars",
    "friendships", "blocks", "invitations", "missed_requests", "social_invite_receipts",
    "circles", "messages", "conversation_reads", "conversation_clears", "agent_settings",
    "card_proposals", "reports", "global_mutes", "circle_members",
    "groups", "group_members"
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

  /** Keep published scripts immutable and compare the 24 active definitions after V3. */
  def verify(base: File): Unit = {
    val v1 = IO.read(location(base), UTF_8).replace("\r\n", "\n")
    def check(sql: String, expected: String, name: String): Unit = {
      val digest = MessageDigest.getInstance("SHA-256").digest(sql.getBytes(UTF_8)).map(b => f"$b%02x").mkString
      require(digest == expected, s"$name must match the reviewed migration")
    }
    def release(name: String): String = IO.read(location(base).getParentFile / name, UTF_8).replace("\r\n", "\n")
    check(v1, "80e0c2061e8ea9eea6cb778c17641b7bf9e068d923ac6f063d4b7b2b59a9eaf4", "V1")
    check(release("V2__simplify_community.sql"), "ae23f2ac7a9f27a12d0d860c755e101faa44545d82c43ef9c25bd56d2e529ac0", "V2")
    check(release("V3__simplify_circles.sql"), "c413a69346384a5d4c90be95132cf99645c84fe10fff42855a54fdc3a9c416cc", "V3")
    val blocks = v1.trim.split("\n\n(?=-- )").map { block =>
      val title = block.takeWhile(_ != '\n')
      title.split(" / ").last -> block.drop(title.length + 1)
    }.toMap
    val current = order.zipWithIndex.map { case (name, index) =>
      val old = blocks(name)
      val body = name match {
        case "player_cards" => old.replaceFirst("(?s)  college text .*?(?=  about text )", "")
        case "circles" => old.replace("'forming',", "")
          .replaceFirst("(?s)  paused_at .*?(?=  created_at )", "")
          .replace("phase IN ('proposed','forming')", "phase = 'proposed'")
          .replace(",\n  CHECK ((phase = 'settled') = (openness IS NOT NULL))", "")
        case "invitations" | "missed_requests" => old
          .replace(",\n  CHECK (subject <> 'circle' OR expires_at IS NULL)", "")
          .replace("subject IN ('circle','group')", "subject = 'group'").replace("'circle',", "")
        case "social_invite_receipts" => old.replaceFirst("  scope text .*\\n", "")
          .replace("  action text NOT NULL,\n  result text NOT NULL,", "  target_id uuid NOT NULL,\n  expires_at timestamptz(3),")
          .replace("  agent_greet_target uuid,\n", "")
          .replaceFirst("(?s)  CHECK .*?(?=  PRIMARY KEY)", "  CHECK (sender_id <> target_id),\n")
          .replace("sender_id,scope,key", "sender_id,key")
          .replace("agent_greet_target IS NOT NULL", "agent_greet_at IS NOT NULL")
          .replace("agent_greet_target", "target_id")
        case _ => old
      }
      s"-- ${index + 1} / $name\n$body"
    }.mkString("", "\n\n", "\n")
    require(build(base) == current, "Table initializers differ from V1 through V3")
  }
}
