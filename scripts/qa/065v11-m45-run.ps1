[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('prepare','all','performance','remaining','smoke')][string]$Phase,
    [string]$DriverRoot,
    [string]$WorkspaceRoot,
    [string]$RunRoot,
    [string]$BaselineJar,
    [string]$CandidateJar,
    [string]$AgentJar
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$candidate = '88fa3031577c73002a1cbe15104307bbab615936'
$baseline = 'edc87f037a7bfd7f768c9d2ad9531958f0a0ed45'
$sourceRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
if (!$WorkspaceRoot) { $WorkspaceRoot = $sourceRoot }
$repo = (Resolve-Path -LiteralPath $WorkspaceRoot).Path
$scratch = Join-Path $repo '.scratch/codex'
if (!$RunRoot) { $RunRoot = Join-Path $scratch '065-v11-m45' }
[void][IO.Directory]::CreateDirectory($RunRoot)
$RunRoot = (Resolve-Path -LiteralPath $RunRoot).Path
if (!$DriverRoot) { $DriverRoot = $sourceRoot }
$DriverRoot = (Resolve-Path -LiteralPath $DriverRoot).Path
$productA = Join-Path $RunRoot 'product-A'
$productM = Join-Path $RunRoot 'product-M'
$dependencies = Join-Path $repo 'frontend/node_modules'

function Save-Json([object]$value, [string]$path) {
    ConvertTo-Json -InputObject $value -Depth 12 | Set-Content -LiteralPath $path
}
function Git-State([string]$checkout, [string]$expected) {
    $head = & git -C $checkout rev-parse HEAD
    if ($LASTEXITCODE -ne 0 -or $head -cne $expected) { throw "Expected $expected at $checkout" }
    $status = @(& git -C $checkout --no-optional-locks status --porcelain)
    if ($LASTEXITCODE -ne 0 -or $status.Count) { throw "Product checkout is dirty: $checkout" }
    [ordered]@{ sha=$head; checkout=$checkout; porcelain=$status }
}
function Prepare-Product([string]$product, [string]$sha) {
    if (!(Test-Path -LiteralPath $product)) {
        $objects = & git -C $repo rev-parse --path-format=absolute --git-path objects
        if ($LASTEXITCODE -ne 0) { throw 'Cannot find repository objects' }
        & git init --quiet --template= -- $product
        if ($LASTEXITCODE -ne 0) { throw 'Cannot initialize isolated repository' }
        $alternate = Join-Path $product '.git/objects/info/alternates'
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $alternate))
        [IO.File]::WriteAllText($alternate, "$objects`n", [Text.UTF8Encoding]::new($false))
        & git -C $product -c core.longpaths=true -c advice.detachedHead=false checkout --detach $sha
        if ($LASTEXITCODE -ne 0) { throw 'Cannot check out the specified product' }
    }
    $lock = Join-Path $product 'frontend/package-lock.json'
    if ((Get-FileHash -LiteralPath $lock).Hash -cne (Get-FileHash -LiteralPath (Join-Path $repo 'frontend/package-lock.json')).Hash) {
        throw 'Installed dependencies do not match the isolated product lockfile'
    }
    $junction = Join-Path $product 'frontend/node_modules'
    if (!(Test-Path -LiteralPath $junction)) {
        New-Item -ItemType Junction -Path $junction -Target $dependencies | Out-Null
    }
    Git-State $product $sha
}

if ($Phase -eq 'prepare') {
    Save-Json ([ordered]@{A=(Prepare-Product $productA $baseline); M=(Prepare-Product $productM $candidate)}) (Join-Path $RunRoot 'prepared.json')
    Write-Host "Prepared $productA and $productM"
    exit 0
}

if (!$BaselineJar) { $BaselineJar = Join-Path $scratch '062-package-edc87f03/unpacked/ahc-lan/ahc-lan.jar' }
if (!$CandidateJar) { $CandidateJar = Join-Path $scratch '062-package-88fa3031/unpacked/ahc-lan/ahc-lan.jar' }
if (!$AgentJar) { $AgentJar = Join-Path $scratch '065-v11-probe-round2/status-write-probe.jar' }
$BaselineJar = (Resolve-Path -LiteralPath $BaselineJar).Path
$CandidateJar = (Resolve-Path -LiteralPath $CandidateJar).Path
$AgentJar = (Resolve-Path -LiteralPath $AgentJar).Path
$expectedA = '9f369e46b667c93eabe4a201eafa83a5ca7cf7bfd3c226bcf968b6aeb1f39466'
$expectedM = '489331a237a30cf0a4e92570216ac80a348fb7f82faeae6850898db0d12e009e'
$agentSeal = (Get-FileHash -LiteralPath $AgentJar).Hash
if ($agentSeal -cne '537EDFE09DAFFA386726D8BE142CD50FC5D159A32145EC2401B464EFE24E347E') { throw 'JVM QA probe hash mismatch' }
$stateA = Git-State $productA $baseline
$stateM = Git-State $productM $candidate
foreach ($tree in 'backend','contract','assets/map/m0-auditorium.tmj','frontend/package-lock.json','frontend/vite.config.ts') {
    $a = & git -C $productA rev-parse "HEAD:$tree"
    $b = & git -C $productM rev-parse "HEAD:$tree"
    if ($LASTEXITCODE -ne 0 -or $a -cne $b) { throw "Control and candidate differ in shared measurement inputs: $tree" }
}
$map = 'assets/map/m0-auditorium.tmj'
if ((Get-FileHash (Join-Path $DriverRoot $map)).Hash -cne (Get-FileHash (Join-Path $productM $map)).Hash) {
    throw 'Driver terrain does not match the measured product map'
}

$java = (Get-Command java.exe -CommandType Application | Select-Object -First 1).Source
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$pgBin = 'D:/PostgreSQL/bin'
$pgPort = 55478
$stamp = [DateTime]::UtcNow.ToString('yyyyMMddHHmmssfff')
$run = Join-Path $RunRoot "run-$stamp-$PID"
[void][IO.Directory]::CreateDirectory($run)
Write-Host "065 v1.1 evidence $run"
$driverPaths = @($PSCommandPath, (Join-Path $PSScriptRoot '065v11-m45-playwright.cjs'),
    (Join-Path $PSScriptRoot '065v11-vite.mjs'), (Join-Path $PSScriptRoot '065v11-m45-smoke.mjs'),
    (Join-Path $PSScriptRoot '065v11-m45-align.mjs'))
$driverPaths += @(Get-ChildItem -LiteralPath (Join-Path $DriverRoot 'frontend/e2e') -Filter 'm45-qa-world*.ts' | Select-Object -ExpandProperty FullName)
$driverPaths += @(Join-Path $DriverRoot 'frontend/package-lock.json')
$drivers = @(Get-FileHash -LiteralPath $driverPaths | Select-Object Path,Hash)
$proofDir = Join-Path $run 'driver'
[void][IO.Directory]::CreateDirectory($proofDir)
Copy-Item -LiteralPath $driverPaths -Destination $proofDir
$config = Join-Path $proofDir '065v11-m45-playwright.cjs'
$viteLauncher = Join-Path $proofDir '065v11-vite.mjs'
$smokeLauncher = Join-Path $proofDir '065v11-m45-smoke.mjs'
$aligner = Join-Path $proofDir '065v11-m45-align.mjs'
$pwRoot = Join-Path $DriverRoot 'frontend'
$usingExternalPg = $Phase -ne 'smoke'
$phases = switch ($Phase) {
    'all' { 'A'; 'B'; 'C'; 'M-extra' }
    'performance' { 'A'; 'B'; 'C' }
    'remaining' { 'M-extra' }
    'smoke' { 'C-smoke' }
}
$portsByPhase = @{ A=@(18710,19780); B=@(18711,19781); C=@(18712,18712); 'M-extra'=@(18713,19783); 'C-smoke'=@(18714,18714) }
$allPorts = @($pgPort) + @(foreach ($name in $phases) { $portsByPhase[$name] })
$password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
$credential = Join-Path $run 'pg-password.local'
$pgData = Join-Path $run 'pgdata'
$pgArgs = @('-h','127.0.0.1','-p',$pgPort,'-U','ahc','-w')
$results = [Collections.Generic.List[object]]::new()

function List-Listeners([int[]]$ports) {
    @([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
        Where-Object Port -in $ports | ForEach-Object { "$($_.Address):$($_.Port)" } | Sort-Object)
}
function Check-Free([int[]]$ports) {
    if ((List-Listeners $ports).Count) { throw "Independent test ports are occupied: $($ports -join ', ')" }
}
function Check-Drivers {
    foreach ($file in $drivers) {
        if ((Get-FileHash -LiteralPath $file.Path).Hash -cne $file.Hash) { throw "Frozen driver changed: $($file.Path)" }
    }
}
function Wait-Url([Diagnostics.Process]$process, [string]$url) {
    $until = [DateTime]::UtcNow.AddMinutes(3)
    do {
        if ($process.HasExited) { throw "Service $($process.Id) exited before $url" }
        try {
            $response = Invoke-WebRequest -NoProxy -TimeoutSec 3 -Uri $url
            if ($response.StatusCode -eq 200) { return $response.Content }
        } catch { }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $until)
    throw "Service did not become ready: $url"
}
function Stop-OwnedProcess([Diagnostics.Process]$process, [string]$log) {
    if ($process -and !$process.HasExited) {
        & taskkill.exe /PID $process.Id /T /F *>> $log
        [void]$process.WaitForExit(10000)
    }
}
function Read-EmbeddedPg([string]$lanUserDirectory) {
    $expected = Join-Path $lanUserDirectory '.ahc-lan/pgdata'
    $expected = [IO.Path]::GetFullPath($expected)
    $pidFile = Join-Path $expected 'postmaster.pid'
    if (!(Test-Path -LiteralPath $pidFile)) { return $null }
    $resolved = (Resolve-Path -LiteralPath $expected).Path
    $lines = Get-Content -LiteralPath $pidFile
    if ($resolved -ine $expected -or $lines.Count -lt 4 -or [IO.Path]::GetFullPath($lines[1]) -ine $expected -or
        $lines[0] -notmatch '^[1-9][0-9]+$' -or $lines[3] -notmatch '^[1-9][0-9]+$') {
        throw 'Embedded PostgreSQL PID file does not identify the exact isolated instance'
    }
    [ordered]@{pid=[int]$lines[0]; port=[int]$lines[3]; data=$resolved}
}
function Start-PrivatePg {
    [IO.File]::WriteAllText($credential, $password, [Text.UTF8Encoding]::new($false))
    & "$pgBin/initdb.exe" '-D' $pgData '--username=ahc' "--pwfile=$credential" '--auth=scram-sha-256' '--encoding=UTF8' '--locale=C' *> (Join-Path $run 'pg-init.log')
    if ($LASTEXITCODE -ne 0) { throw 'Private PostgreSQL initdb failed' }
    $pgLog = Join-Path $run 'pg-server.log'
    $pgStartArgs = @('-D', "`"$pgData`"", '-l', "`"$pgLog`"", '-o', "`"-p $pgPort -h 127.0.0.1 -c max_connections=100`"", '-t','90','-w','start')
    $started = Start-Process -FilePath "$pgBin/pg_ctl.exe" -ArgumentList $pgStartArgs -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $run 'pg-start.log') -RedirectStandardError (Join-Path $run 'pg-start.stderr.log')
    if ((!$started.WaitForExit(55000) -and !$started.WaitForExit(55000)) -or $started.ExitCode -ne 0) { throw 'Private PostgreSQL did not start' }
    if ((List-Listeners @($pgPort)) -cne "127.0.0.1:$pgPort") { throw 'Private PostgreSQL loopback constraint failed' }
}

Check-Free $allPorts
Save-Json ([ordered]@{
    utc=[DateTime]::UtcNow.ToString('o'); phase=$Phase; phases=@($phases); products=@($stateA,$stateM)
    driverRoot=$DriverRoot; driverHead=(& git -C $DriverRoot rev-parse HEAD); driverFiles=$drivers
    java=$java; node=$node; javaagent=$AgentJar; javaagentSha256=$agentSeal
    processorCount=[Environment]::ProcessorCount; nodeVersion=(& $node --version); preflightListeners=(List-Listeners @(18710..18719+19780..19789+55476..55479))
    backendPorts=$portsByPhase
}) (Join-Path $run 'run.json')
& $java '-XX:ActiveProcessorCount=4' '-Xms96m' '-Xmx640m' '-XX:+PrintCommandLineFlags' '-version' *> (Join-Path $run 'jvm-ergonomics.log')
if ($LASTEXITCODE -ne 0) { throw 'Unable to capture JVM settings' }

try {
    if ($usingExternalPg) { Start-PrivatePg }
    foreach ($name in $phases) {
        $stage = Join-Path $run $name
        $evidence = Join-Path $stage 'evidence'
        $temp = Join-Path $stage 'temp'
        $lanUserDirectory = Join-Path $stage 'home'
        foreach ($folder in $evidence,$temp,$lanUserDirectory) { [void][IO.Directory]::CreateDirectory($folder) }
        $isLan = $name -in @('C','C-smoke')
        $product = if ($name -eq 'A') { $productA } else { $productM }
        $sha = if ($name -eq 'A') { $baseline } else { $candidate }
        $jar = if ($name -eq 'A') { $BaselineJar } else { $CandidateJar }
        $seal = if ($name -eq 'A') { $expectedA } else { $expectedM }
        $backendPort,$webPort = $portsByPhase[$name]
        $origin = "http://127.0.0.1:$webPort"
        $database = "ahc_065_v11_" + $name.ToLowerInvariant().Replace('-','_') + "_$PID"
        $jvmTrace = Join-Path $stage 'jvm-trace.jsonl'
        $viteTrace = Join-Path $stage 'vite-trace.jsonl'
        $javaProcess = $null
        $viteProcess = $null
        $exit = $null
        $problem = $null
        $embeddedPg = $null
        $start = [DateTime]::UtcNow.ToString('o')
        Write-Host "Running $name | $sha | $origin"
        try {
            Check-Drivers
            Check-Free @($backendPort,$webPort)
            Save-Json (Git-State $product $sha) (Join-Path $stage 'git-before.json')
            if ((Get-FileHash -LiteralPath $jar).Hash -ine $seal) { throw 'Sealed backend JAR differs from the official package' }
            $env:AHC_HTTP_HOST = '127.0.0.1'
            $env:AHC_HTTP_PORT = "$backendPort"
            $env:AHC_WEB_PORT = "$webPort"
            $env:AHC_PUBLIC_ORIGIN = $origin
            $env:AHC_LAN = "$isLan".ToLowerInvariant()
            $env:AHC_COOKIE_SECURE = 'false'
            $env:AHC_MAP_PATH = Join-Path $product $map
            $env:AHC_VITE_CACHE = Join-Path $stage 'vite-cache'
            $env:AHC_065_VITE_TRACE = $viteTrace
            $env:AHC_065_DRIVER_ROOT = $DriverRoot
            $env:AHC_065_PLAYWRIGHT_JSON = Join-Path $stage 'playwright.json'
            $env:AHC_E2E_EVIDENCE_DIR = $evidence
            $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $scratch 'browsers'
            $env:DEBUG = 'pw:browser'
            $env:TEMP = $temp
            $env:TMP = $temp
            Remove-Item Env:AHC_WALK_TRACE,Env:AHC_RATE_UNAUTH_PER_MIN -ErrorAction SilentlyContinue
            if (!$isLan) {
                $env:PGPASSWORD = $password
                & "$pgBin/createdb.exe" @pgArgs '--template=template0' $database *> (Join-Path $stage 'createdb.log')
                if ($LASTEXITCODE -ne 0) { throw 'New template0 database creation failed' }
                $proof = & "$pgBin/psql.exe" @pgArgs -XAt -v ON_ERROR_STOP=1 -d $database -c "SELECT current_database(),current_setting('server_version_num'), current_setting('max_connections'), current_setting('shared_buffers'), current_setting('fsync'), current_setting('synchronous_commit'), (SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema'))"
                if ($LASTEXITCODE -ne 0 -or $proof -notmatch '\|0$') { throw 'External database was not empty' }
                $proof | Set-Content -LiteralPath (Join-Path $stage 'database-before.txt')
                $env:AHC_DB_URL = "jdbc:postgresql://127.0.0.1:$pgPort/$database"
                $env:AHC_DB_USER = 'ahc'
                $env:AHC_DB_PASSWORD = $password
            } else {
                Remove-Item Env:AHC_DB_URL,Env:AHC_DB_USER,Env:AHC_DB_PASSWORD -ErrorAction SilentlyContinue
                if (Test-Path -LiteralPath (Join-Path $lanUserDirectory '.ahc-lan')) { throw 'LAN package profile must be unused' }
            }
            $argFile = Join-Path $stage 'java-args.txt'
            $launch = @('-XX:ActiveProcessorCount=4','-Xms96m','-Xmx640m','-Dfile.encoding=UTF-8',
                ('"-Duser.home=' + $lanUserDirectory.Replace('\','/') + '"'),('"-javaagent:' + $AgentJar.Replace('\','/') + '=' + $jvmTrace.Replace('\','/') + '"'))
            $archive = '"' + $jar.Replace('\','/') + '"'
            if ($isLan) { $launch += @('-jar',$archive,'--port',"$backendPort") } else { $launch += @('-cp',$archive,'ahc.Main') }
            [IO.File]::WriteAllLines($argFile,[string[]]$launch,[Text.UTF8Encoding]::new($false))
            $backendLog = Join-Path $stage 'backend.log'
            $backendError = Join-Path $stage 'backend.stderr.log'
            $javaProcess = Start-Process -FilePath $java -ArgumentList ('@"' + $argFile + '"') -WorkingDirectory (Join-Path $product 'backend') -WindowStyle Hidden -PassThru -RedirectStandardOutput $backendLog -RedirectStandardError $backendError
            Remove-Item Env:PGPASSWORD,Env:AHC_DB_PASSWORD -ErrorAction SilentlyContinue
            $backendInfo = Wait-Url $javaProcess "http://127.0.0.1:$backendPort/api/v1/world/info"
            if (!(Test-Path -LiteralPath $jvmTrace) -or !(Select-String -LiteralPath $backendError -SimpleMatch 'AHC QA FS2 socket write call sites: 1' -Quiet)) {
                throw 'JVM socket-write probe did not instrument exactly one call site'
            }
            if (!$isLan) {
                $viteProcess = Start-Process -FilePath $node -ArgumentList ('"' + $viteLauncher + '"') -WorkingDirectory (Join-Path $product 'frontend') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $stage 'vite.log') -RedirectStandardError (Join-Path $stage 'vite.stderr.log')
                $proxiedInfo = Wait-Url $viteProcess "$origin/api/v1/world/info"
                if ($proxiedInfo -cne $backendInfo) { throw 'Vite did not proxy to the dedicated backend' }
            } else {
                $embeddedPg = Read-EmbeddedPg $lanUserDirectory
                if (!$embeddedPg) { throw 'Direct package has no isolated embedded PostgreSQL' }
                $index = Wait-Url $javaProcess "$origin/"
                $bundle = [regex]::Match($index,'src="(/assets/index-[^"]+\.js)"').Groups[1].Value
                if ($bundle -cne '/assets/index-Dh5ZaZH_.js') { throw 'Direct LAN entry does not match the official package' }
                $download = Join-Path $temp 'official-entry.js'
                Invoke-WebRequest -Uri "$origin$bundle" -NoProxy -OutFile $download -TimeoutSec 10
                $entrySha = (Get-FileHash -LiteralPath $download).Hash.ToLowerInvariant()
                if ($entrySha -cne '4893c6df47fd6888141d3119e6070be1159893ea10139f81f00f8f8f87d51386') { throw 'Direct LAN static entry hash mismatch' }
                $embeddedVersion = Get-Content -LiteralPath (Join-Path $lanUserDirectory '.ahc-lan/pgdata/PG_VERSION')
                Save-Json ([ordered]@{bundle=$bundle; sha256=$entrySha; vite=$false; embeddedPgPid=$embeddedPg.pid;
                    embeddedPgPort=$embeddedPg.port; embeddedPgMajor=$embeddedVersion; isolatedHome=$lanUserDirectory}) (Join-Path $stage 'lan-package.json')
            }
            $backendInfo | Set-Content -LiteralPath (Join-Path $stage 'world-info.json')
            Save-Json ([ordered]@{
                sha=$sha; jar=$jar; jarSha256=$seal; utc=[DateTime]::UtcNow.ToString('o'); origin=$origin
                backendPid=$javaProcess.Id; backendPort=$backendPort; webPort=$webPort
                vitePid=$(if($viteProcess){$viteProcess.Id}); lan=$isLan; postgresPort=$(if(!$isLan){$pgPort})
                listeners=(List-Listeners @(18710..18719+19780..19789+55476..55479)); workers=1; retries=0
            }) (Join-Path $stage 'ready.json')
            Push-Location -LiteralPath $pwRoot
            try {
                if ($name -eq 'C-smoke') {
                    & $node $smokeLauncher $origin $evidence *> (Join-Path $stage 'playwright.log')
                } else {
                    $selection = if ($name -eq 'M-extra') { '--grep-invert' } else { '--grep' }
                    & $node 'node_modules/@playwright/test/cli.js' 'test' 'e2e/m45-qa-world.spec.ts' '--config' $config $selection '055 A6' '--output' (Join-Path $stage 'playwright') *> (Join-Path $stage 'playwright.log')
                }
                $exit = $LASTEXITCODE
            } finally { Pop-Location }
        } catch {
            $problem = $_.Exception.Message
        } finally {
            Remove-Item Env:PGPASSWORD,Env:AHC_DB_PASSWORD -ErrorAction SilentlyContinue
            if ($javaProcess -and !$javaProcess.HasExited -and (Test-Path -LiteralPath $jvmTrace)) {
                [IO.File]::WriteAllText("$jvmTrace.stop", '')
                $until = [DateTime]::UtcNow.AddSeconds(10)
                $probeEnd = $false
                do {
                    $probeEnd = (Get-Content -LiteralPath $jvmTrace -Tail 2) -match '"event":"probe-end","incomplete":false'
                    if (!$probeEnd) { Start-Sleep -Milliseconds 100 }
                } until ($probeEnd -or [DateTime]::UtcNow -ge $until)
                if (!$probeEnd) { $problem = (@($problem,'JVM probe completion marker missing') | Where-Object { $_ }) -join ' | ' }
            }
            foreach ($child in $viteProcess,$javaProcess) { Stop-OwnedProcess $child (Join-Path $stage 'stop.log') }
            try {
                Check-Free @($backendPort,$webPort)
                if ($isLan) {
                    $remainingPg = Read-EmbeddedPg $lanUserDirectory
                    if ($remainingPg -and (List-Listeners @($remainingPg.port)).Count) {
                        if ($embeddedPg -and ($remainingPg.pid -ne $embeddedPg.pid -or $remainingPg.port -ne $embeddedPg.port)) {
                            throw 'Embedded PostgreSQL identity changed after launch'
                        }
                        $postmaster = Get-Process -Id $remainingPg.pid -ErrorAction Stop
                        if ($postmaster.ProcessName -ne 'postgres') { throw 'Embedded PostgreSQL PID is no longer a postgres process' }
                        & "$pgBin/pg_ctl.exe" '-D' $remainingPg.data '-m' 'fast' '-t' '15' '-w' 'stop' *> (Join-Path $stage 'embedded-pg-stop.log')
                        if ($LASTEXITCODE -ne 0) { throw 'The isolated embedded PostgreSQL shutdown failed' }
                    }
                    if ($embeddedPg) {
                        Check-Free @($embeddedPg.port)
                        Save-Json ([ordered]@{pid=$embeddedPg.pid; port=$embeddedPg.port; released=$true}) (Join-Path $stage 'embedded-pg-cleanup.json')
                    }
                }
                Check-Drivers
                Save-Json (Git-State $product $sha) (Join-Path $stage 'git-after.json')
                if ((Get-FileHash -LiteralPath $jar).Hash -ine $seal) { throw 'Backend artifact changed during the measurement' }
            } catch { $problem = (@($problem,$_.Exception.Message) | Where-Object { $_ }) -join ' | ' }
        }
        $report = Join-Path $stage 'playwright.json'
        $stats = if (Test-Path -LiteralPath $report) { (Get-Content -Raw -LiteralPath $report | ConvertFrom-Json).stats }
        $result = [ordered]@{stage=$name; sha=$sha; startedUtc=$start; endedUtc=[DateTime]::UtcNow.ToString('o');
            playwrightExitCode=$exit; stats=$stats; infrastructureError=$problem; backendReleased=!(List-Listeners @($backendPort,$webPort)).Count}
        Save-Json $result (Join-Path $stage 'result.json')
        $results.Add($result)
        Write-Host "$name Playwright=$exit $problem"
    }
} finally {
    $pgStop = $null
    if (Test-Path -LiteralPath (Join-Path $pgData 'postmaster.pid')) {
        & "$pgBin/pg_ctl.exe" '-D' $pgData '-m' 'fast' '-w' 'stop' *> (Join-Path $run 'pg-stop.log')
        $pgStop = $LASTEXITCODE
    }
    if (Test-Path -LiteralPath $credential) { Remove-Item -LiteralPath $credential }
    Save-Json ([ordered]@{endedUtc=[DateTime]::UtcNow.ToString('o'); postgresStopExit=$pgStop; remainingListeners=(List-Listeners $allPorts); phases=$results.ToArray()}) (Join-Path $run 'summary.json')
}
if ($Phase -in @('all','performance','smoke')) {
    & $node $aligner $run
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
if ($results | Where-Object { $_.infrastructureError -or $_.playwrightExitCode -ne 0 }) { exit 1 }
exit 0
