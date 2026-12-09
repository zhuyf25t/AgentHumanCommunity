// AgentHumanCommunity 后端（README §4、§6）
// 依赖版本由 Claude 固定；若某版本无法解析，Codex 可换成同一主版本中能解析的最近版本，并在回执中列出（collab/PROTOCOL.md §8）。

ThisBuild / scalaVersion := "3.3.4"
ThisBuild / organization := "ahc"

val catsEffectVersion = "3.5.7"
val http4sVersion     = "0.23.30"
val tapirVersion      = "1.11.11"
val circeVersion      = "0.14.10"
val apispecVersion    = "0.11.3"
val logbackVersion    = "1.5.12"
val munitVersion      = "1.0.3"
val munitCEVersion    = "2.0.0"
val doobieVersion     = "1.0.0-RC8"
val flywayVersion     = "11.20.3"
val jdbcVersion       = "42.7.15"
val pgBinaryGroup     = "io.zonky.test.postgres"
val pgBinaryVersion   = "16.16.0"
lazy val lanResources = taskKey[File]("Stage the built frontend, map and Agent skill for the LAN jar")

lazy val LoadTests = config("loadTests") extend Test
val excludeLoad = Tests.Argument(TestFrameworks.MUnit, "--exclude-tags=Load")

lazy val root = (project in file("."))
  .configs(LoadTests)
  .settings(LoadTests / testListeners := Nil)
  .settings(inConfig(LoadTests)(Defaults.testTasks ++ testReportSettings))
  .settings(
    name := "ahc-backend",
    scalacOptions ++= Seq("-deprecation", "-feature", "-unchecked", "-Wunused:imports", "-Xmax-inlines:128"),
    libraryDependencies ++= Seq(
      "org.tpolecat"                  %% "doobie-core"         % doobieVersion,
      "org.tpolecat"                  %% "doobie-hikari"       % doobieVersion,
      "org.tpolecat"                  %% "doobie-postgres"     % doobieVersion,
      "org.flywaydb"                   % "flyway-core"         % flywayVersion,
      "org.flywaydb"                   % "flyway-database-postgresql" % flywayVersion,
      "org.postgresql"                 % "postgresql"          % jdbcVersion,
      ("io.zonky.test"                 % "embedded-postgres"   % "2.2.3").excludeAll(ExclusionRule(organization = pgBinaryGroup)),
      "org.typelevel"                 %% "cats-effect"         % catsEffectVersion,
      "org.http4s"                    %% "http4s-ember-server" % http4sVersion,
      "com.softwaremill.sttp.tapir"   %% "tapir-core"          % tapirVersion,
      "com.softwaremill.sttp.tapir"   %% "tapir-http4s-server" % tapirVersion,
      "com.softwaremill.sttp.tapir"   %% "tapir-json-circe"    % tapirVersion,
      "com.softwaremill.sttp.tapir"   %% "tapir-openapi-docs"  % tapirVersion,
      "com.softwaremill.sttp.apispec" %% "openapi-circe"       % apispecVersion,
      "io.circe"                      %% "circe-core"          % circeVersion,
      "io.circe"                      %% "circe-parser"        % circeVersion,
      "ch.qos.logback"                 % "logback-classic"     % logbackVersion,
      "org.typelevel"                 %% "cats-effect-testkit" % catsEffectVersion % Test,
      "org.scalameta"                 %% "munit"               % munitVersion   % Test,
      "org.typelevel"                 %% "munit-cats-effect"   % munitCEVersion % Test
    ),
    libraryDependencies ++= Seq("windows-amd64", "darwin-amd64", "darwin-arm64v8",
      "linux-amd64", "linux-arm64v8", "linux-amd64-alpine").map(platform =>
      pgBinaryGroup % s"embedded-postgres-binaries-$platform" % pgBinaryVersion % Runtime),
    lanResources := {
      val repo = baseDirectory.value.getParentFile
      val web = repo / "frontend" / "dist"
      require((web / "index.html").isFile, "Build the frontend with scripts/lan/build before assembly")
      val stage = target.value / "lan-resources"
      IO.delete(stage)
      IO.copyDirectory(web, stage / "lan" / "web")
      IO.copyFile(baseDirectory.value / "src" / "assembly" / "logback.xml", stage / "logback.xml")
      IO.copyFile(repo / "assets" / "map" / "m0-auditorium.tmj", stage / "lan" / "map.tmj")
      val skillFiles = Seq("SKILL.md", "ahc.mjs", "ahc-mcp.mjs", "tools.json")
      skillFiles.foreach { name =>
        IO.copyFile(repo / "agent-skill" / name, stage / "lan" / "skill" / name)
      }
      // M6.1：工具包版本 = 各文件的 SHA-256。ahc.mjs 用它判断自己是否过期，ahc setup / update 用它校验下载。
      val hashes = skillFiles.map { name =>
        val bytes = IO.readBytes(repo / "agent-skill" / name)
        val hex = java.security.MessageDigest.getInstance("SHA-256").digest(bytes).map("%02x".format(_)).mkString
        s"""    "$name": "$hex""""
      }
      IO.write(stage / "lan" / "skill" / "version.json",
        hashes.mkString("{\n  \"format\": \"ahc-skill/1\",\n  \"files\": {\n", ",\n", "\n  }\n}\n"))
      stage
    },
    assembly / mainClass := Some("ahc.LanMain"),
    assembly / assemblyJarName := "ahc-lan.jar",
    assembly / fullClasspath := (Runtime / fullClasspath).value :+ Attributed.blank(lanResources.value),
    assembly / assemblyMergeStrategy := {
      case path if path.endsWith("module-info.class") => MergeStrategy.discard
      case path => MergeStrategy.defaultMergeStrategy(path)
    },
    Compile / run / mainClass := Some("ahc.Main"),
    Compile / run / fork := true,
    // These suites exercise a real PostgreSQL instance and wall-clock gateway deadlines.
    Test / parallelExecution := false,
    Test / testOptions += excludeLoad,
    // DriverManager 的自动发现只执行一次，而同一会话的测试可以使用不同的类加载器。
    Test / testOptions += Tests.Setup { (loader: ClassLoader) =>
      Class.forName("org.postgresql.Driver", true, loader)
      // Initialize the binding on the setup thread before suites request a Logback appender.
      Class.forName("org.slf4j.LoggerFactory", true, loader).getMethod("getILoggerFactory").invoke(null)
      ()
    },
    LoadTests / fullClasspath := (Test / fullClasspath).value,
    LoadTests / definedTests := (Test / definedTests).value,
    LoadTests / testOptions := (Test / testOptions).value.filterNot(_ == excludeLoad) :+
      Tests.Argument(TestFrameworks.MUnit, "--include-tags=Load"),
    LoadTests / parallelExecution := false,
    LoadTests / testReportsDirectory := target.value / "load-test-reports",
    LoadTests / testListeners += {
      val log = streams.value.log
      new TestReportListener {
        private def record(phase: String, suite: String): Unit = {
          val utc = java.time.Instant.now()
          val monotonicNs = System.nanoTime()
          log.info(s"AHC_LOAD_SUITE phase=$phase suite=$suite utc=$utc monotonicNs=$monotonicNs")
        }
        def startGroup(suite: String): Unit = record("start", suite)
        def testEvent(event: TestEvent): Unit = ()
        def endGroup(suite: String, result: sbt.protocol.testing.TestResult): Unit = record("end", suite)
        def endGroup(suite: String, error: Throwable): Unit = record("end", suite)
      }
    }
  )

addCommandAlias("loadTest", "LoadTests / test")
