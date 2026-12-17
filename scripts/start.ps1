# Windows PowerShell 5.1 and PowerShell 7
$jar = Join-Path -Path $PSScriptRoot -ChildPath 'ahc-lan.jar'
$entry = Get-Item -LiteralPath $jar -ErrorAction SilentlyContinue
if (-not $entry -or $entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    [Console]::Error.WriteLine('Extract the entire ahc-lan ZIP before starting (missing ahc-lan.jar).')
    exit 1
}
$java = Get-Command -Name java -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $java) {
    [Console]::Error.WriteLine('Install Java 21 or newer and add java to PATH.')
    exit 1
}
# --version reports to stdout on recent JDKs. Never merge JVM input or
# output during the actual game, so console signals reach it directly.
$versionOutput = & $java.Source --version
if ($LASTEXITCODE -ne 0 -or ($versionOutput -join "`n") -notmatch '(?m)^(?:openjdk|java) ([0-9]+)\b' -or [int]$Matches[1] -lt 21) {
    [Console]::Error.WriteLine('Java 21 or newer is required. Check java -version.')
    exit 1
}
& $java.Source -jar $jar @args
exit $LASTEXITCODE
