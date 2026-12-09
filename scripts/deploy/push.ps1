# 从开发机发布到服务器（M6 W4）。在仓库根目录运行：
#   powershell -File scripts\deploy\push.ps1 -Server ubuntu@<服务器IP> [-Key $HOME\.ssh\ahc_deploy] [-SkipBuild]
# 做的事：构建 ahc-lan.jar（与局域网包同一份产物）→ 把 deploy/ 里的部署文件和 jar 传到 /srv/ahc →
#        在服务器上运行 deploy.sh <提交号>（发布前备份、健康检查、失败自动回滚）。
# 只用 SSH 密钥登录；脚本不读、不传任何密码。服务器上的 .env 由所有者在服务器上填写，不经过这里。
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [string]$Key = "$HOME\.ssh\ahc_deploy",
  [switch]$SkipBuild,
  [switch]$AllowDirty
)
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $root
$tools = "$env:LOCALAPPDATA\Programs\ahc-tools\env.ps1"
if (-not (Get-Command git -ErrorAction SilentlyContinue) -and (Test-Path $tools)) { . $tools }

$dirty = git status --porcelain -- backend frontend assets agent-skill deploy
if ($dirty -and -not $AllowDirty) { throw "工作区有未提交的改动（backend/frontend/assets/agent-skill/deploy）。先提交，保证线上版本能对上提交号；或加 -AllowDirty。" }
$tag = (git rev-parse --short=12 HEAD).Trim()
if ($dirty) { $tag = "$tag-dirty" }

if (-not $SkipBuild) {
  Write-Host "== 构建 jar（$tag）"
  & powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lan\build.ps1
  if ($LASTEXITCODE -ne 0) { throw "构建失败" }
}
$jar = Join-Path $root "dist\ahc-lan\ahc-lan.jar"
if (-not (Test-Path $jar)) { throw "找不到 $jar" }

$ssh = @("-i", $Key, "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=accept-new")
function Invoke-Remote([string]$command) {
  & ssh @ssh $Server $command
  if ($LASTEXITCODE -ne 0) { throw "远端命令失败：$command" }
}

Write-Host "== 上传部署文件与 jar"
Invoke-Remote "mkdir -p /srv/ahc/releases/$tag"
$files = "deploy\docker-compose.prod.yml", "deploy\Caddyfile", "deploy\backend.Dockerfile", "deploy\.env.prod.example",
  "deploy\deploy.sh", "deploy\backup.sh", "deploy\restore.sh", "deploy\server-bootstrap.sh", "deploy\RUNBOOK.md"
& scp @ssh $files "${Server}:/srv/ahc/"
if ($LASTEXITCODE -ne 0) { throw "上传部署文件失败" }
& scp @ssh $jar "${Server}:/srv/ahc/releases/$tag/ahc-lan.jar"
if ($LASTEXITCODE -ne 0) { throw "上传 jar 失败" }

Write-Host "== 服务器上发布 $tag"
Invoke-Remote "cd /srv/ahc && sed -i 's/\r$//' *.sh && bash deploy.sh $tag"
