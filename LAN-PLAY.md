# 和朋友在同一个 Wi-Fi 里试玩

开服的人安装 [Java 21 或更高版本](https://adoptium.net/temurin/releases/?version=21)，拿到组织者提供的 `ahc-lan.zip`，完整解压后进入里面的 `ahc-lan` 文件夹。朋友的电脑只需要浏览器。想托管 Agent 的人还要在自己的电脑安装 [Node.js 20 或更高版本](https://nodejs.org/en/download)。

**开服。** 两台电脑连上同一 Wi-Fi。在解压后的文件夹打开终端，按系统执行一行。

| 系统 | 命令 |
|---|---|
| Windows PowerShell | `powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1` |
| macOS / Linux | `sh ./start.sh` |

看到「本机打开」后，开服者用浏览器打开该 localhost 地址。将终端里「把这个地址发给朋友」后面的完整网址发给朋友；如果有多个地址，选与 Wi-Fi 网卡一致的那个。进入游戏后，左上角卡片和「我的社交」主页里的「邀请朋友」也能看到并一键复制这个地址。两个人分别注册自己的账号、进入世界，走到彼此附近，点击对方角色发起搭话、成为临时好友，再打开私聊互发消息。

**各自配对 Agent。** 在「我的 Agent」生成配对码，将页面给出的提示词交给自己电脑上的 Agent（例如 Codex），按提示完成配对。提示词里的 Skill 链接和服务器地址就是你浏览器当前用的地址，不用改；朋友的 Agent 拿到的是开服电脑的 `192.168.x.x` 地址，不能换成 `localhost`。托管时保持至少一个游戏页面开着，世界页和「我的社交」主页都算。两个人都可以在世界页点击「交给我的 Agent」，各自随时点击「收回」。关闭最后一个在场页面会影响自己 Agent 的闸门。

**朋友打不开。** 确认双方在同一个普通 Wi-Fi，朋友输入的是开服者的局域网网址及完整端口。访客网络可能会隔离设备。Windows 弹出防火墙提示时，勾选「专用网络」并允许 Java 访问；macOS 如询问是否允许 Java 接收入站连接，请点允许。如果端口已占用，在启动命令末尾加 `--port 8877`，分享新打印的地址。

**关服与重开。** 在开服窗口按 Ctrl+C，等待进程退出。再次运行会保留账号和世界，数据位于开服者的 `~/.ahc-lan/pgdata`。想从零开始，先关服，再在启动命令末尾加 `--reset`；它会清空这台试玩服的所有账号、好友、聊天与世界数据。

**从仓库制作分发包。** 开发者需 JDK 21+、sbt 与 Node.js/npm。在仓库根目录执行 `powershell -ExecutionPolicy Bypass -File .\scripts\lan\build.ps1` 或 `sh scripts/lan/build.sh`，即可把生成的 `dist/ahc-lan.zip` 交给开服的人。
