# 重启局域网服务器并清空世界（--reset）。依赖出生点 / 空世界的 e2e（m1-walk、m3-*）跑之前调用：
# 黄圈会一直留在世界里，上一轮留下的同名圈会让 m3-circles 的横幅指向旧圈（2026-12-08 r20 查明）。
. C:\Users\Administrator\AppData\Local\Programs\ahc-tools\env.ps1
Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Sleep 2
# 按命令行匹配：孤儿 postgres（--forkaux）的 Get-Process .Path 取不到，按 Path 过滤会漏掉它；
# 它和卡住的 initdb 会让下一次 --reset 的 initdb 永远挂起（r35：之后每次都 NOT ready）。
Get-CimInstance Win32_Process -Filter "Name='postgres.exe' OR Name='initdb.exe' OR Name='pg_ctl.exe'" |
  Where-Object { $_.CommandLine -like '*embedded-pg*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 1
$env:AHC_RATE_UNAUTH_PER_MIN = '600'
$java = (Get-Command java).Source
Start-Process -FilePath $java -ArgumentList '-Xmx512m', '-jar', 'ahc-lan.jar', '--port', '8080', '--reset' `
  -WorkingDirectory C:\AHC-Lab\server -WindowStyle Hidden `
  -RedirectStandardOutput C:\AHC-Lab\logs\server-8080.log -RedirectStandardError C:\AHC-Lab\logs\server-8080.err.log
$deadline = (Get-Date).AddSeconds(120)
$ready = $false
while (-not $ready -and (Get-Date) -lt $deadline) {
  try { Invoke-WebRequest http://localhost:8080/api/v1/world/info -UseBasicParsing -TimeoutSec 3 | Out-Null; $ready = $true }
  catch { Start-Sleep 3 }
}
if (-not $ready) { "fresh world NOT ready after 120s"; exit 1 }
# 能应答不等于热好了：JVM 刚起来的几十秒还在编译，本机只有 2 核，这时 4 个页面同时连 WebSocket
# 会卡在「连接中」超过 5 秒（r27：m3-circles ① 冷启动失败）。等 java 的 CPU 降到半个核以下再开测，最多 30 秒。
$jvm = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess
$calm = (Get-Date).AddSeconds(30)
while ($jvm -and (Get-Date) -lt $calm) {
  $before = (Get-Process -Id $jvm -ErrorAction SilentlyContinue).CPU
  Start-Sleep 3
  $after = (Get-Process -Id $jvm -ErrorAction SilentlyContinue).CPU
  if ($null -eq $after -or ($after - $before) / 3 -lt 0.5) { break }
}
"fresh world ready"; exit 0
