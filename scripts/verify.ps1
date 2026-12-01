$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$steps = @(
    @{ Directory = 'backend'; Command = 'sbt'; Arguments = @('test') }
    @{ Directory = 'backend'; Command = 'sbt'; Arguments = @('loadTest') }
    @{ Directory = 'backend'; Command = 'sbt'; Arguments = @('runMain ahc.ContractExport ../contract') }
    @{ Directory = 'frontend'; Command = 'npm.cmd'; Arguments = @('run', 'gen:api') }
    @{ Directory = 'frontend'; Command = 'npm.cmd'; Arguments = @('run', 'typecheck') }
    @{ Directory = 'frontend'; Command = 'npm.cmd'; Arguments = @('test') }
    @{ Directory = 'frontend'; Command = 'npm.cmd'; Arguments = @('run', 'build') }
    @{ Directory = '.'; Command = 'node'; Arguments = @('--test', 'agent-skill/test/') }
)

$results = foreach ($step in $steps) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $code = 1
    Push-Location (Join-Path $root $step.Directory)
    try {
        $arguments = $step.Arguments
        & $step.Command @arguments | Out-Host
        $code = $LASTEXITCODE
    } catch {
        Write-Warning $_.Exception.Message
    } finally {
        Pop-Location
        $timer.Stop()
    }
    [pscustomobject]@{
        Step = "$($step.Directory)> $($step.Command) $($arguments -join ' ')"
        Seconds = [math]::Round($timer.Elapsed.TotalSeconds, 2)
        ExitCode = $code
    }
    if ($code -ne 0) { break }
}
$results | Format-Table -AutoSize | Out-Host
exit @($results)[-1].ExitCode
