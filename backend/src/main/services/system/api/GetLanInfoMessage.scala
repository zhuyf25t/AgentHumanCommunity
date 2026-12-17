package services.system.api

import cats.effect.IO
import java.net.{Inet4Address, NetworkInterface}
import scala.jdk.CollectionConverters.*
import services.system.objects.{AppConfig, CommandError, DeploymentMode, LanInfo}
import services.system.utils.LanHttp

/** Discover usable local sharing URLs. Neither Host nor proxy headers influence the result. */
final case class GetLanInfoMessage()(using config: AppConfig)
    extends NoRequestMessage[Either[CommandError, LanInfo]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, LanInfo]] =
    if config.mode != DeploymentMode.LAN then IO.pure(Right(LanInfo(Nil)))
    else IO.blocking {
      val addresses = NetworkInterface.getNetworkInterfaces.asScala
        .filter(i => i.isUp && !i.isLoopback)
        .flatMap(_.getInetAddresses.asScala)
        .collect { case address: Inet4Address => address.getHostAddress }
      Right(GetLanInfoMessage.urls(addresses, config.port.value))
    }

object GetLanInfoMessage:
  private[system] def urls(addresses: Iterator[String], port: Int): LanInfo =
    LanInfo(addresses.filter(LanHttp.privateIPv4).toSet.toList.sorted
      .map(host => s"http://$host:$port"))
