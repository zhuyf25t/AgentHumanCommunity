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

lazy val root = (project in file("."))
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
      "org.scalameta"                 %% "munit"               % munitVersion   % Test,
      "org.typelevel"                 %% "munit-cats-effect"   % munitCEVersion % Test
    ),
    Compile / run / fork := true
  )
