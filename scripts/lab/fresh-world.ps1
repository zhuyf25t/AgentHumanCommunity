# 重启局域网服务器并清空世界（--reset）。依赖出生点 / 空世界的 e2e（m1-walk、m3-*）跑之前调用：
# 黄圈会一直留在世界里，上一轮留下的同名圈会让 m3-circles 的横幅指向旧圈（2026-12-08 r20 查明）。
. C:\Users\Administrator\AppData\Local\Programs\ahc-tools\env.ps1
Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Sleep 2
Get-Process postgres -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*embedded-pg*' } |
  Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep 1
$env:AHC_RATE_UNAUTH_PER_MIN = '600'
$java = (Get-Command java).Source
Start-Process -FilePath $java -ArgumentList '-Xmx512m', '-jar', 'ahc-lan.jar', '--port', '8080', '--reset' `
  -WorkingDirectory C:\AHC-Lab\server -WindowStyle Hidden `
  -RedirectStandardOutput C:\AHC-Lab\logs\server-8080.log -RedirectStandardError C:\AHC-Lab\logs\server-8080.err.log
$deadline = (Get-Date).AddSeconds(120)
while ((Get-Date) -lt $deadline) {
  try { Invoke-WebRequest http://localhost:8080/api/v1/world/info -UseBasicParsing -TimeoutSec 3 | Out-Null; "fresh world ready"; exit 0 }
  catch { Start-Sleep 3 }
}
"fresh world NOT ready after 120s"; exit 1
