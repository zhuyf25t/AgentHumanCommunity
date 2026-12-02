param(
    [Parameter(Mandatory)][string]$ProductJar,
    [Parameter(Mandatory)][string]$OutputDir
)
$ErrorActionPreference = 'Stop'
$product = (Resolve-Path -LiteralPath $ProductJar).Path
$output = [IO.Directory]::CreateDirectory($OutputDir).FullName
$classes = [IO.Directory]::CreateDirectory((Join-Path $output 'classes')).FullName
$sources = @((Join-Path $PSScriptRoot 'StatusWriteAgent.java'), (Join-Path $PSScriptRoot 'StatusWriteLog.java'))
& javac --release 25 -encoding UTF-8 -cp $product -d $classes @sources
if ($LASTEXITCODE -ne 0) { throw 'Timing probe compilation failed.' }
$manifest = Join-Path $output 'MANIFEST.MF'
[IO.File]::WriteAllLines($manifest, @('Manifest-Version: 1.0', 'Premain-Class: ahc.qa.StatusWriteAgent', ''), [Text.Encoding]::ASCII)
$probe = Join-Path $output 'status-write-probe.jar'
& jar --create --file $probe --date=2020-01-01T00:00:00Z --manifest $manifest -C $classes ahc
if ($LASTEXITCODE -ne 0) { throw 'Timing probe packaging failed.' }
Get-FileHash -LiteralPath $probe -Algorithm SHA256
