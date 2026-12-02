$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$out = Join-Path $repo 'dist/ahc-lan'
$previousSkillUrl = $env:VITE_AHC_SKILL_URL
Push-Location (Join-Path $repo 'frontend')
try {
    if (-not (Test-Path -LiteralPath 'node_modules/.bin/vite.cmd')) {
        & npm.cmd ci
        if ($LASTEXITCODE) { throw 'npm ci failed' }
    }
    $env:VITE_AHC_SKILL_URL = '/skill/SKILL.md'
    & npm.cmd run build
    if ($LASTEXITCODE) { throw 'Frontend build failed' }
} finally {
    $env:VITE_AHC_SKILL_URL = $previousSkillUrl
    Pop-Location
}
Push-Location (Join-Path $repo 'backend')
try {
    & sbt assembly
    if ($LASTEXITCODE) { throw 'sbt assembly failed' }
    $jars = @(Get-ChildItem 'target/scala-*/ahc-lan.jar' -File)
    if ($jars.Count -ne 1) { throw 'Expected one assembled ahc-lan.jar' }
    [void](New-Item -ItemType Directory -Path $out -Force)
    Copy-Item -LiteralPath $jars[0].FullName -Destination $out
} finally { Pop-Location }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'start.ps1') -Destination $out
$shellScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'start.sh')).Replace("`r`n", "`n")
[IO.File]::WriteAllText((Join-Path $out 'start.sh'), $shellScript, [Text.UTF8Encoding]::new($false))
Copy-Item -LiteralPath (Join-Path $repo 'LAN-PLAY.md') -Destination $out
$dist = Split-Path -Parent $out
& jar --create --file (Join-Path $dist 'ahc-lan.zip') --no-manifest -C $dist ahc-lan
if ($LASTEXITCODE) { throw 'Could not create the distributable zip' }
Write-Output "LAN package: $dist/ahc-lan.zip"
