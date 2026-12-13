# For a disposable GitHub-hosted Windows runner only, never a customer PC.
param(
  [Parameter(Mandatory=$true)][string]$Installer,
  [Parameter(Mandatory=$true)][string]$RunnerTemp
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_EVENT_NAME -ne 'pull_request') {
  throw 'The clean-install check must run on a disposable GitHub-hosted PR runner.'
}

$installerPath = (Resolve-Path -LiteralPath $Installer).Path
# electron-builder skips an immediate node_modules directory in a FileSet.
# Compare the separately copied resource to the staged bundle both before
# and after NSIS; this catches missing files before diagnosing loader errors.
$stagedBundle = (Resolve-Path -LiteralPath './electron/server-bundle').Path
$unpackedBundle = Join-Path (Split-Path -Parent $installerPath) 'win-unpacked/resources/server-bundle'
$nativeDir = Join-Path $stagedBundle 'node_modules/@img/sharp-win32-x64/lib'
$nativeFiles = @(Get-ChildItem -LiteralPath $nativeDir -File | Where-Object { $_.Extension -in '.node', '.dll' })
if (!($nativeFiles | Where-Object Extension -eq '.node') -or !($nativeFiles | Where-Object Extension -eq '.dll')) {
  throw 'Staging did not produce both the Windows Sharp addon and its DLLs.'
}
$bundleFiles = @(
  'index.js'
  'node_modules/sharp/package.json'
  'node_modules/sharp/lib/index.js'
  'node_modules/@img/sharp-win32-x64/package.json'
  'node_modules/tesseract.js/package.json'
) + @($nativeFiles | ForEach-Object { "node_modules/@img/sharp-win32-x64/lib/$($_.Name)" })
function Assert-BundleCopy([string]$Destination, [string]$Stage) {
  foreach ($file in $bundleFiles) {
    $source = Join-Path $stagedBundle $file
    $copy = Join-Path $Destination $file
    if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw "Staged bundle missing: $file" }
    if (!(Test-Path -LiteralPath $copy -PathType Leaf)) { throw "${Stage} bundle missing: $file" }
    if ((Get-FileHash -LiteralPath $source).Hash -ne (Get-FileHash -LiteralPath $copy).Hash) {
      throw "${Stage} bundle differs from staging: $file"
    }
  }
  Write-Host "$Stage bundle matches staged backend and media files."
}
Assert-BundleCopy $unpackedBundle 'Unpacked'

$installDir = Join-Path $RunnerTemp 'KobeOS-Pilot'
$exe = Join-Path $installDir 'KobeOS.exe'
if (Test-Path -LiteralPath $installDir) { throw 'The pilot path is not empty.' }
$existingProfile = Join-Path $env:APPDATA 'kobeos'
if (Test-Path -LiteralPath $existingProfile) { throw 'The runner already has a KobeOS profile.' }

# /D must be the last NSIS argument and must not be quoted, even with spaces.
$setup = Start-Process -FilePath $installerPath -ArgumentList "/S /currentuser /D=$installDir" -PassThru -WindowStyle Hidden
if (!$setup.WaitForExit(180000)) {
  & taskkill.exe /PID $setup.Id /T /F | Out-Null
  throw 'The Windows installer did not exit within three minutes.'
}
if ($setup.ExitCode -ne 0 -or !(Test-Path -LiteralPath $exe -PathType Leaf)) {
  throw "NSIS exit code $($setup.ExitCode); expected a native KobeOS executable."
}

$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$shortcut = Join-Path $desktop 'KobeOS.lnk'
if (!(Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw 'The installer did not create the normal desktop shortcut.' }
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
if ($link.TargetPath -ine $exe) { throw 'The normal desktop shortcut does not point to the installed executable.' }

# Verify the actual installed media runtime in the same Electron Node mode
# that KobeOS uses for the API. Do not fall back to the checkout's modules.
$installedBundle = Join-Path $installDir 'resources/server-bundle'
Assert-BundleCopy $installedBundle 'Installed'
node ./scripts/verify-installed-sharp.cjs $exe $installedBundle
if ($LASTEXITCODE -ne 0) { throw 'Installed Windows image conversion failed.' }

$port = 49227
$existingProcesses = @(Get-Process -Name KobeOS -ErrorAction SilentlyContinue)
Write-Host "KobeOS processes before explicit launch: $($existingProcesses.Count)"
$stdout = Join-Path $RunnerTemp 'KobeOS-Pilot.stdout.log'
$stderr = Join-Path $RunnerTemp 'KobeOS-Pilot.stderr.log'
$process = Start-Process -FilePath $link.TargetPath -ArgumentList "--remote-debugging-port=$port --remote-debugging-address=127.0.0.1" -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
try {
  # Only inspect loopback endpoints of this disposable runner, with no actual account.
  @'
import assert from "node:assert/strict";
const port = process.argv[2];
const until = Date.now() + 180_000;
const heading = "Array.from(document.querySelectorAll('h1,h2')).some(h => h.textContent.trim() === 'English or Kiswahili?' && h.getClientRects().length > 0)";
const cleanCode = (error) => {
  const code = error?.cause?.code ?? error?.code ?? error?.name;
  return /^(?:[A-Z][A-Z_0-9]{1,30}|TimeoutError|TypeError|SyntaxError|AssertionError)$/.test(code) ? code : "unknown";
};
async function checkApi() {
  let stage = "connect";
  try {
    const http = await fetch("http://127.0.0.1:3000/api/health", { signal: AbortSignal.timeout(2500) });
    if (!http.ok) return "HTTP " + http.status;
    stage = "read health";
    const data = await http.json();
    return data.status === "ok" ? "ok" : "health not OK";
  } catch (error) {
    return stage + ": " + cleanCode(error);
  }
}
async function checkRenderer() {
  let stage = "connect";
  let socket;
  try {
    const devtools = await fetch("http://127.0.0.1:" + port + "/json/list", { signal: AbortSignal.timeout(2500) });
    if (!devtools.ok) return "HTTP " + devtools.status;
    stage = "list windows";
    const pages = await devtools.json();
    const renderer = pages.find(page => page.type === "page" && /\/dist\/index\.html(?:[?#].*)?$/.test(page.url));
    if (!renderer) return "KobeOS renderer not open";
    stage = "connect to renderer";
    socket = new WebSocket(renderer.webSocketDebuggerUrl);
    const opened = Promise.withResolvers();
    socket.addEventListener("open", opened.resolve, { once: true });
    socket.addEventListener("error", opened.reject, { once: true });
    await Promise.race([opened.promise, new Promise((_, reject) => setTimeout(reject, 2000, new DOMException("Timed out", "TimeoutError")))]);
    stage = "read the onboarding screen";
    const reply = Promise.withResolvers();
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (message.id === 1) reply.resolve(message.result?.result?.value);
    });
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: heading, returnByValue: true } }));
    const visible = await Promise.race([reply.promise, new Promise((_, reject) => setTimeout(reject, 2000, new DOMException("Timed out", "TimeoutError")))]);
    return visible === true ? "ok" : "language-first heading not visible";
  } catch (error) {
    return stage + ": " + cleanCode(error);
  } finally {
    socket?.close();
  }
}
let last;
while (Date.now() < until) {
  const [api, renderer] = await Promise.all([checkApi(), checkRenderer()]);
  const current = "Embedded API: " + api + "; Electron renderer: " + renderer;
  if (current !== last) console.log(current);
  last = current;
  if (api === "ok" && renderer === "ok") {
    console.log("Installed shortcut target reached a healthy embedded API and rendered language-first onboarding.");
    process.exit(0);
  }
  await new Promise(resolve => setTimeout(resolve, 2000));
}
assert.fail("Fresh native launch did not finish. " + last);
'@ | node --input-type=module - $port
  if ($LASTEXITCODE -ne 0) { throw 'The installed KobeOS application did not pass the native launch check.' }
} finally {
  $process.Refresh()
  if ($process.HasExited) {
    Write-Host "KobeOS process exited: $($process.ExitCode)"
  } else {
    Write-Host "KobeOS process was still running at the end of the probe."
  }
  # Report fixed diagnostic labels only; do not upload raw app output or env.
  try {
    $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
      Where-Object { $_.LocalPort -in @(3000, 5433, $port) })
    foreach ($listener in $listeners) {
      $ownerProcess = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
      Write-Host "Listener $($listener.LocalPort): $($ownerProcess.ProcessName) (PID $($listener.OwningProcess))"
    }
    $startLog = (Get-Content -LiteralPath $stdout,$stderr -Tail 350 -ErrorAction SilentlyContinue) -join [Environment]::NewLine
    $signals = [ordered]@{
      'Embedded database initialization' = '\[pg-bootstrap\] Running initdb'
      'Database initialization complete' = '\[pg-bootstrap\] initdb complete'
      'Database initialization failed' = 'initdb (?:exited with code|timed out)'
      'Database startup failed' = 'postgres (?:exited early with code|did not log)'
      'Windows rejected elevated database startup' = 'administrative permissions'
      'Native binary could not find its DLL' = '0xc0000135|3221225781|-1073741515'
      'PostgreSQL ready' = '\[pg-bootstrap\] PostgreSQL ready'
      'Backend child exited' = '\[KobeOS\] Backend exited'
      'Backend child launch failed' = '\[backend\] spawn failed'
      'Server bundle missing' = 'Server bundle not found'
      'Native module load error' = 'ERR_DLOPEN_FAILED'
      'Required module missing' = 'MODULE_NOT_FOUND|Cannot find module'
      'Application error at launch' = 'A JavaScript error occurred in the main process|Uncaught Exception'
    }
    foreach ($signal in $signals.GetEnumerator()) {
      if ($startLog -match $signal.Value) { Write-Host "Startup log signal: $($signal.Key)" }
    }
    # Missing dependencies are actionable. Report an allowlisted package name
    # or short relative JS asset only, not absolute paths, raw logs or env.
    $matchesFound = [regex]::Matches($startLog, '(?i)Cannot find (?:module|package) [''"](?<specifier>(?:@?[A-Za-z0-9_-][A-Za-z0-9_./-]{0,117}|\./[A-Za-z0-9_-][A-Za-z0-9_./-]{0,115}))[''"]')
    $specifiers = $matchesFound | ForEach-Object { $_.Groups['specifier'].Value } |
      Where-Object { $_ -notmatch '(?:^|/)\.\.(?:/|$)' } | Select-Object -Unique -First 6
    foreach ($specifier in $specifiers) { Write-Host "Missing bundled dependency: $specifier" }
    $frame = [regex]::Match($startLog, '(?i)[\\/]server-bundle[\\/](?<frame>(?:[A-Za-z0-9_.-]+[\\/]){0,4}[A-Za-z0-9_.-]{1,70}\.(?:c?js):\d{1,7}:\d{1,7})')
    if ($frame.Success -and $frame.Groups['frame'].Value -notmatch '(?:^|[\\/])\.\.(?:[\\/]|$)') {
      Write-Host "First backend bundle frame: $($frame.Groups['frame'].Value)"
    }
  } catch {
    Write-Host 'Could not collect runner-side launch diagnostics.'
  }
  if (!$process.HasExited) { & taskkill.exe /PID $process.Id /T /F | Out-Null }
}
