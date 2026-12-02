$ErrorActionPreference = 'Stop'
$java = Get-Command java -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$version = ''
if ($java) {
    $ErrorActionPreference = 'Continue'
    $version = (& $java.Source -version 2>&1 | Out-String)
    $ErrorActionPreference = 'Stop'
}
if ($version -notmatch 'version\s+"(\d+)' -or [int]$Matches[1] -lt 21) {
    Write-Output 'Java 21+ is required: https://adoptium.net/temurin/releases/?version=21'
    exit 1
}
$jar = Join-Path $PSScriptRoot 'ahc-lan.jar'
if (-not (Test-Path -LiteralPath $jar -PathType Leaf)) {
    $build = Join-Path $PSScriptRoot 'build.ps1'
    if (-not (Test-Path -LiteralPath $build -PathType Leaf)) { throw 'ahc-lan.jar is missing. Extract the entire LAN package first.' }
    $repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
    $jar = Join-Path $repo 'dist/ahc-lan/ahc-lan.jar'
    if (-not (Test-Path -LiteralPath $jar -PathType Leaf)) { & $build }
}
& $java.Source -jar $jar @args
exit $LASTEXITCODE
