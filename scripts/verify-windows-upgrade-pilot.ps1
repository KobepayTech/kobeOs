# This script intentionally refuses to operate on a real computer or profile.
param([Parameter(Mandatory=$true)][string]$Work)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:GITHUB_EVENT_NAME -ne 'pull_request' -or $env:GITHUB_REPOSITORY -ne 'KobepayTech/kobeOs' -or
    [IO.Path]::GetFullPath($Work) -ine (Join-Path $env:RUNNER_TEMP 'KobeOS-Upgrade-Pilot')) {
  throw 'Use only on the disposable draft PR runner.'
}
$profileDir = Join-Path $env:APPDATA 'kobeos'
$directory = Join-Path $Work 'installed'
$exe = Join-Path $directory 'KobeOS.exe'
$pgdata = Join-Path $profileDir 'pgdata'
$profileBackup = Join-Path $Work 'baseline-profile'
$directoryBackup = Join-Path $Work 'baseline-install'
$marker = Join-Path $profileDir 'mvp-upgrade-fixture.txt'
$shortcut = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'KobeOS.lnk'
$shortcutBackup = Join-Path $Work 'KobeOS-baseline.lnk'
$fixture = 'kobeos-synthetic-legacy-pilot'
if ((Test-Path -LiteralPath $profileDir) -or (Test-Path -LiteralPath $directory) -or
    (Test-Path -LiteralPath $shortcut) -or (Get-Process -Name KobeOS -ErrorAction SilentlyContinue) -or
    (Get-NetTCPConnection -LocalPort 3000,5433 -State Listen -ErrorAction SilentlyContinue)) {
  throw 'Expected an empty Windows test machine.'
}
$installers = @(Get-ChildItem -LiteralPath (Join-Path $Work 'candidate') -Recurse -File -Filter 'KobeOS-Setup-*.exe')
if ($installers.Count -ne 1) { throw 'Expected exactly one candidate installer.' }
function Install-Pilot([string]$Setup) {
  $installer = Start-Process -FilePath $Setup -ArgumentList "/S /currentuser /D=$directory" -PassThru -WindowStyle Hidden
  if (!$installer.WaitForExit(180000)) {
    & taskkill.exe /PID $installer.Id /T /F | Out-Null
    throw 'Pilot setup timed out.'
  }
  if ($installer.ExitCode -ne 0 -or !(Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw "Pilot setup failed with exit code $($installer.ExitCode)."
  }
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
  if ($link.TargetPath -ine $exe) { throw 'Installer did not register the expected desktop shortcut.' }
}
function Get-PgBin {
  $resources = Join-Path $directory 'resources'
  $cmd = Get-ChildItem -LiteralPath $resources -Filter pg_ctl.exe -File -Recurse |
    Where-Object {
      (Test-Path -LiteralPath (Join-Path $_.DirectoryName 'postgres.exe') -PathType Leaf) -and
      (Test-Path -LiteralPath (Join-Path $_.DirectoryName 'initdb.exe') -PathType Leaf)
    } | Select-Object -First 1
  if (!$cmd) { throw 'Installed application is missing its PostgreSQL server tools.' }
  Write-Host 'Located installed PostgreSQL server tools.'
  return $cmd.DirectoryName
}
function Run-Tool([string]$Command, [string[]]$Arguments) {
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) { throw "${Command}: PostgreSQL utility exited with $LASTEXITCODE." }
}
function Start-FixtureDb([string]$Bin) {
  Run-Tool (Join-Path $Bin 'pg_ctl.exe') @('-D', $pgdata, '-w', '-t', '25', '-l',
    (Join-Path $Work 'fixture-postgres.log'), '-o', '-p 5433 -c listen_addresses=127.0.0.1', 'start')
}
function Stop-FixtureDb([string]$Bin) {
  if (Test-Path -LiteralPath (Join-Path $pgdata 'postmaster.pid')) {
    Run-Tool (Join-Path $Bin 'pg_ctl.exe') @('-D', $pgdata, '-w', '-t', '25', '-m', 'fast', 'stop')
  }
}
# The distributed package only needs PostgreSQL server tools. Use a pinned,
# separate SQL client to inspect the disposable loopback database.
function Run-FixtureSql([string]$Database, [string]$Query) {
  $modulePath = Join-Path $Work 'node_modules/pg'
  $value = @'
const { Client } = require(process.argv[2]);
const client = new Client({ host: '127.0.0.1', port: 5433, user: 'kobeos',
  database: process.argv[3], connectionTimeoutMillis: 5000, statement_timeout: 8000, ssl: false });
(async () => {
  await client.connect();
  try {
    const result = await client.query(process.argv[4]);
    if (!Array.isArray(result) && result.rows.length === 1 && typeof result.rows[0].value === 'string') {
      process.stdout.write(result.rows[0].value + '\n');
    }
  } finally { await client.end(); }
})().catch(error => {
  const code = String(error?.code ?? '');
  console.error('Fixture SQL failed:', /^[A-Z0-9_]{1,30}$/.test(code) ? code : 'unknown');
  process.exitCode = 1;
});
'@ | node --input-type=commonjs - $modulePath $Database $Query
  if ($LASTEXITCODE -ne 0) { throw 'Synthetic database query failed.' }
  return $value
}
function Read-Fixture([string]$Expected) {
  $value = Run-FixtureSql 'kobeos' 'SELECT value FROM public.mvp_upgrade_probe WHERE id = 1'
  if ($value -cne $Expected) { throw 'The synthetic database record was not preserved as expected.' }
  if ((Get-Content -Raw -LiteralPath $marker).Trim() -cne $Expected) { throw 'The synthetic profile file did not survive.' }
}
function Copy-Tree([string]$Source, [string]$Destination) {
  & robocopy.exe $Source $Destination /E /XJ /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw 'Could not copy the complete pilot backup.' }
}

# A synthetic-only cluster built by the older installed PostgreSQL tools.
Install-Pilot (Join-Path $Work 'baseline.exe')
$oldBin = Get-PgBin
$oldExe = (Get-FileHash -LiteralPath $exe).Hash
$oldAsar = (Get-FileHash -LiteralPath (Join-Path $directory 'resources/app.asar')).Hash
New-Item -ItemType Directory -Path $profileDir | Out-Null
Set-Content -LiteralPath $marker -Value $fixture -Encoding ASCII
$pw = Join-Path $Work 'fixture-pg-password'
$env:PGPASSWORD = 'kobeos_live' # the application's built-in localhost fixture default, not a credential for a service
Set-Content -LiteralPath $pw -Value $env:PGPASSWORD -Encoding ASCII
try {
  Run-Tool (Join-Path $oldBin 'initdb.exe') @('-D',$pgdata,'-U','kobeos','--auth=scram-sha-256',"--pwfile=$pw")
} finally { Remove-Item -LiteralPath $pw }
Start-FixtureDb $oldBin
try {
  Run-FixtureSql 'postgres' 'CREATE DATABASE kobeos'
  Run-FixtureSql 'kobeos' "CREATE TABLE public.mvp_upgrade_probe (id integer PRIMARY KEY, value text NOT NULL); INSERT INTO public.mvp_upgrade_probe VALUES (1, '$fixture');"
  Read-Fixture $fixture
} finally { Stop-FixtureDb $oldBin }
Copy-Tree $profileDir $profileBackup
Copy-Tree $directory $directoryBackup
Copy-Item -LiteralPath $shortcut -Destination $shortcutBackup
if ((Get-FileHash -LiteralPath (Join-Path $directoryBackup 'KobeOS.exe')).Hash -cne $oldExe -or
    (Get-FileHash -LiteralPath (Join-Path $directoryBackup 'resources/app.asar')).Hash -cne $oldAsar) {
  throw 'The baseline binary backup did not match.'
}

# Install the exact clean-tested candidate over the older setup in place.
$env:KOBE_AUTO_UPDATE = 'off'
Install-Pilot $installers[0].FullName
$newBin = Get-PgBin
$newAsar = (Get-FileHash -LiteralPath (Join-Path $directory 'resources/app.asar')).Hash
if ($newAsar -ceq $oldAsar) { throw 'Setup did not replace the application payload.' }
$running = Start-Process -FilePath $exe -PassThru
try {
  $deadline = [DateTime]::UtcNow.AddSeconds(120)
  $healthy = $false
  while ([DateTime]::UtcNow -lt $deadline) {
    if ($running.HasExited) { throw 'Candidate exited during upgrade launch.' }
    try {
      $healthy = (Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 2).status -eq 'ok'
    } catch {}
    if ($healthy) { break }
    Start-Sleep -Seconds 2
  }
  if (!$healthy) { throw 'Candidate API did not become healthy on the seeded profile.' }
  Read-Fixture $fixture
  Run-FixtureSql 'kobeos' "UPDATE public.mvp_upgrade_probe SET value = 'candidate-only' WHERE id = 1"
  $changed = Run-FixtureSql 'kobeos' 'SELECT value FROM public.mvp_upgrade_probe WHERE id = 1'
  if ($changed -cne 'candidate-only') { throw 'The rollback test did not change the candidate database.' }
  Write-Host 'Candidate started after in-place install and read the older seeded database and profile.'
} finally {
  if (!$running.HasExited) {
    if (!$running.CloseMainWindow() -or !$running.WaitForExit(18000)) {
      & taskkill.exe /PID $running.Id /T /F | Out-Null
      if (!$running.WaitForExit(10000)) { throw 'Could not stop the candidate process tree.' }
    }
  }
  Stop-FixtureDb $newBin
}

# Restore both trees from a cold snapshot, not only the application archive.
Move-Item -LiteralPath $directory -Destination (Join-Path $Work 'candidate-after-test')
Move-Item -LiteralPath $profileDir -Destination (Join-Path $Work 'candidate-profile-after-test')
Move-Item -LiteralPath $directoryBackup -Destination $directory
Move-Item -LiteralPath $profileBackup -Destination $profileDir
Copy-Item -LiteralPath $shortcutBackup -Destination $shortcut -Force
if ((Get-FileHash -LiteralPath $exe).Hash -cne $oldExe -or
    (Get-FileHash -LiteralPath (Join-Path $directory 'resources/app.asar')).Hash -cne $oldAsar) {
  throw 'Restored binaries do not match the published baseline.'
}
$oldBin = Get-PgBin
Start-FixtureDb $oldBin
try { Read-Fixture $fixture } finally { Stop-FixtureDb $oldBin }
Write-Host 'Cold rollback restored baseline binaries, profile and readable original database. Candidate-only write was reversed.'
