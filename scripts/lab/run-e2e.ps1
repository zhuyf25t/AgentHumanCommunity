# 测试台 e2e 运行器（本机 2 vCPU 实验室；路径按 C:\AHC-Lab 布置）。
# 用法：scripts\lab\run-e2e.ps1 [spec ...]     例：scripts\lab\run-e2e.ps1 m1-profile 059-home
# - 结果：C:\AHC-Lab\logs\e2e-<spec>.txt 与汇总 e2e-summary.txt；用例之间停 75 秒，让上一轮的账号过完离场宽限。
# - AHC_E2E_CONFIG=playwright.jar.config.ts 改测 8080 上的局域网包（m1-walk、m3-circles 读 /src，只能走 Vite）。
# - 依赖出生点或空世界的用例先清空世界（fresh-world.ps1）；AHC_E2E_FRESH=0 可关闭，=all 让每个用例都在干净世界里跑（重跑失败用例时用）。
. C:\Users\Administrator\AppData\Local\Programs\ahc-tools\env.ps1
Set-Location C:\AgentHumanCommunity\frontend
$env:PLAYWRIGHT_BROWSERS_PATH = 'C:\AHC-Lab\ms-playwright'
if (-not $env:AHC_E2E_CONFIG) { $env:AHC_E2E_CONFIG = 'playwright.config.ts' }
$specs = 'm1-auth','m1-profile','m3-friends','m4-pairing','m4-relay','m4-delegation','m3-circles','059-home','059-block','m5-permanent-friends','m45-owner-ask'
if ($args.Count) { $specs = $args }
"" | Out-File C:\AHC-Lab\logs\e2e-summary.txt -Encoding utf8
# 黄圈会一直留在世界里：上一轮留下的同名圈会让 m3-circles 的横幅指向旧圈（r20 查明），出生点附近的旧角色也会挡住搭话断言。
$needsFresh = 'm1-walk','m3-circles','m3-acceptance','m3-friends','059-repel'   # 059-repel 要走到出生点旁边的空格（r25）
foreach ($s in $specs) {
  if ($env:AHC_E2E_FRESH -eq 'all' -or ($env:AHC_E2E_FRESH -ne '0' -and $needsFresh -contains $s)) {
    $fresh = & (Join-Path $PSScriptRoot 'fresh-world.ps1')
    Set-Location C:\AgentHumanCommunity\frontend   # env.ps1 会改当前目录
    "$s :: ($fresh)" | Out-File C:\AHC-Lab\logs\e2e-summary.txt -Append -Encoding utf8
  }
  $out = npx playwright test "e2e/$s.spec.ts" --config $env:AHC_E2E_CONFIG --reporter=line 2>&1
  $out | Out-File "C:\AHC-Lab\logs\e2e-$s.txt" -Encoding utf8
  $tail = ($out | Select-String -Pattern '\d+ (passed|failed|flaky|skipped)' | ForEach-Object { $_.Line.Trim() }) -join ' | '
  "$s :: $tail" | Out-File C:\AHC-Lab\logs\e2e-summary.txt -Append -Encoding utf8
  Start-Sleep 75
}
"done" | Out-File C:\AHC-Lab\logs\e2e-summary.txt -Append -Encoding utf8
