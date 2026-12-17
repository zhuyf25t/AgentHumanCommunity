package services.system.api

import cats.effect.{IO, Resource}
import doobie.ConnectionIO
import services.system.objects.{CommandError, LocalKey}

/** A single plan's short-lived scope. Nested plans must reuse this instance. */
trait Connection:
  def run[A](program: ConnectionIO[A]): IO[A]
  def hold[A](resource: Resource[IO, A]): IO[A]
  def once[A](key: LocalKey[A], acquire: Resource[IO, A]): IO[A]
  def beforeCommit(check: IO[Either[CommandError, Unit]]): IO[Unit]
  def afterCommit(effect: IO[Unit]): IO[Unit]
