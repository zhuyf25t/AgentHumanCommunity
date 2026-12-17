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


lazy val verifyBaseline = taskKey[Unit]("Validate the initial schema")
lazy val writeBaseline = taskKey[Unit]("Build the initial schema before first release")
lazy val loadTest = taskKey[Unit]("Run the isolated gateway load test")
lazy val root = (project in file(".")).settings(
    name := "ahc-tp-backend",
    Compile / scalaSource := (Compile / sourceDirectory).value,
    Test / scalaSource := (Test / sourceDirectory).value,
    Compile / unmanagedResources / excludeFilter := HiddenFileFilter || "V*__*.sql",
    Compile / resourceGenerators += Def.task {
      val src = (Compile / resourceDirectory).value
      (src * "V*__*.sql").get.map { version =>
        val out = (Compile / resourceManaged).value / "db" / "migration" / version.getName
        IO.copyFile(version,out)
        out
      }
    }.taskValue,
    scalacOptions ++= Seq("-deprecation", "-feature", "-unchecked", "-Yno-enrich-error-messages", "-Xmax-inlines:128"),
    verifyBaseline := Baseline.verify(baseDirectory.value),
    writeBaseline := Baseline.write(baseDirectory.value),
    maxErrors := 3000,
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
      val stage = target.value / "lan-resources"
      val web = repo / "frontend" / "dist"
      require((web / "index.html").isFile,"Please build the frontend first")
      IO.delete(stage)
      IO.copyDirectory(web,stage / "lan" / "web")
      val assets = if ((repo / "dist" / "assets" / "ready.json").isFile) repo / "dist" / "assets" else repo / "assets"
      val check = scala.sys.process.Process(Seq("node","scripts/assets/checkAssets.mjs","--root",assets.getAbsolutePath),repo)
      require(check.! == 0,"Invalid asset pack")
      IO.copyDirectory(assets / "staging",stage / "lan" / "assets" / "staging")
      IO.copyFile(assets / "ready.json",stage / "lan" / "assets" / "ready.json")
      val skill = repo / "dist" / "skill"
      for (item <- Seq("ahc.mjs","ahc-mcp.mjs","SKILL.md","tools.json","version.json"))
        IO.copyFile(skill / item,stage / "lan" / "skill" / item)
      stage
    },
    Compile / resourceGenerators += Def.task {
      val src = baseDirectory.value.getParentFile / "assets"
      val dest = (Compile / resourceManaged).value / "lan" / "assets"
      val files = ((src / "staging") ** "*").get.filter(_.isFile) ++ (src * "ready.json").get
      files.map { item =>
        val targetFile = dest / IO.relativize(src,item).get
        IO.copyFile(item,targetFile)
        targetFile
      }
    }.taskValue,
    assembly / mainClass := Some("services.system.LanMain"),
    assembly / assemblyJarName := "ahc-lan.jar",
    assembly / fullClasspath := (Runtime / fullClasspath).value :+ Attributed.blank(lanResources.value),
    assembly / assemblyMergeStrategy := {
      case path if path.endsWith("module-info.class") => MergeStrategy.discard
      case path => MergeStrategy.defaultMergeStrategy(path)
    },
    Compile / run / mainClass := Some("services.system.Main"),
    Compile / run / fork := true,

    Test / parallelExecution := false,
    Test / logBuffered := false,
    Test / fork := true,
    Test / javaOptions ++= Seq("-XX:ActiveProcessorCount=4", "-Dfile.encoding=UTF-8"),
    Test / run / fork := true,
    loadTest := {
      val _ = (Test / compile).value
      val cp = (Test / fullClasspath).value.files
      val options = ForkOptions().withWorkingDirectory(baseDirectory.value)
        .withRunJVMOptions(Vector("-Dahc.load=true", "-Dfile.encoding=UTF-8", "-XX:ActiveProcessorCount=4"))
      val code = Fork.java(options, Seq("-classpath",cp.mkString(java.io.File.pathSeparator), "services.realtime.GatewayLoadCase"))
      require(code == 0, "Gateway load test failed, exit " + code)
    }
)
