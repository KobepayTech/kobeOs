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

$port = 49227
$process = Start-Process -FilePath $link.TargetPath -ArgumentList "--remote-debugging-port=$port --remote-debugging-address=127.0.0.1" -PassThru
try {
  # Inspect only this disposable local process, without a user account or any real records.
  @'
import assert from "node:assert/strict";
const port = process.argv[2];
const until = Date.now() + 180_000;
let failure = "no local service";
while (Date.now() < until) {
  let socket;
  try {
    const http = await fetch("http://127.0.0.1:3000/api/health", { signal: AbortSignal.timeout(2500) });
    assert.ok(http.ok, "embedded API did not return HTTP success");
    const health = await http.json();
    assert.equal(health.status, "ok", "embedded API health was not OK");
    const devtools = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) });
    const pages = await devtools.json();
    const renderer = pages.find(page => page.type === "page" && /\/dist\/index\.html(?:[?#].*)?$/.test(page.url));
    assert.ok(renderer, "installed application renderer was not open");
    socket = new WebSocket(renderer.webSocketDebuggerUrl);
    const opened = Promise.withResolvers();
    socket.addEventListener("open", opened.resolve, { once: true });
    socket.addEventListener("error", opened.reject, { once: true });
    await Promise.race([opened.promise, new Promise((_, reject) => setTimeout(reject, 2000, Error("local renderer connection timeout")))]);
    const reply = Promise.withResolvers();
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (message.id === 1) reply.resolve(message.result?.result?.value);
    });
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: {
      expression: "Array.from(document.querySelectorAll('h1,h2')).some(h => h.textContent.trim() === 'English or Kiswahili?' && h.getClientRects().length > 0)",
      returnByValue: true,
    }}));
    const visible = await Promise.race([reply.promise, new Promise((_, reject) => setTimeout(reject, 2000, Error("local renderer inspection timeout")))]);
    assert.equal(visible, true, "language-first onboarding not rendered");
    console.log("Installed shortcut target reached a healthy embedded API and rendered language-first onboarding.");
    process.exit(0);
  } catch (error) { failure = error.message; }
  finally { socket?.close(); }
  await new Promise(resolve => setTimeout(resolve, 2000));
}
throw Error(`The fresh native launch did not finish: ${failure}`);
'@ | node --input-type=module - $port
  if ($LASTEXITCODE -ne 0) { throw 'The installed KobeOS application did not pass the native launch check.' }
} finally {
  $process.Refresh()
  if (!$process.HasExited) { & taskkill.exe /PID $process.Id /T /F | Out-Null }
}
