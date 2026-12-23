# CatChat Desktop installer for Windows, fast channel (test builds from GitHub). Run it in PowerShell:
#
#   irm https://catatui.cs.montana.edu/desktop/install.ps1 | iex
#
# To update, run the same command again. The installer closes CatChat Desktop (fast channel) first. The app's update
# button (card-40) runs this script with CATCHAT_DESKTOP_RELAUNCH=1: then the script starts the app again at the end.
# The script builds the new version next to the old one, and swaps them at the end. If a step fails, the old version stays.
#
# The fast channel is not the signed CatChat Desktop app from UIT. It gets newer versions sooner.
# The installer puts all files in ~\.catchat-desktop (not in ~\.catchat: the agent can write there):
#   node\     a private copy of Node.js, for the install and the build
#   npm\      the CatChat CLI package (the agent that CatChat Desktop starts)
#   desktop\  the CatChat Desktop app (the desktop folder of the repository), built on this computer
# It adds "CatChat Desktop (fast)" to the Start menu.
# It does not need git, administrator rights, or an installed Node.js.
# CatChat Desktop keeps your sign-in, settings, and chats in ~\.catchat, the same as the UIT app.
# To remove the fast channel: delete ~\.catchat-desktop and the Start menu item "CatChat Desktop (fast)".

# "iex" runs the script in the student's PowerShell session. The script block keeps the variables
# and settings local. The script uses "throw" and not "exit", because "exit" closes the window.
& {
  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue" # The progress bar makes downloads very slow in Windows PowerShell 5.1.
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

  # The commit to install. The CLI and the app come from the same commit. To release a new version, change it.
  # Keep it the same as in install.sh and install-linux.sh.
  $Commit = "960f54c42cc4b1df1dfc08e81b2a792a3367cc4d"
  $NodeLine = "latest-v24.x" # Node.js LTS line
  $App = if ($env:CATCHAT_DESKTOP_APP) { $env:CATCHAT_DESKTOP_APP } else { Join-Path $HOME ".catchat-desktop" }
  $Desktop = Join-Path $App "desktop"
  # The new version builds in these folders. The swap at the end moves them to npm\ and desktop\.
  $NewNpm = Join-Path $App "npm.new"
  $NewDesktop = Join-Path $App "desktop.new"
  # Antivirus or Explorer can hold a file for some seconds, so try 5 times.
  function Remove-Retry($path) {
    for ($i = 1; (Test-Path $path) -and $i -le 5; $i++) {
      try { Remove-Item -Recurse -Force $path }
      catch {
        if ($i -eq 5) { Fail "cannot remove $path ($($_.Exception.Message)). Close CatChat Desktop and all File Explorer windows in $App, then run this script again." }
        Start-Sleep -Seconds 2
      }
    }
  }

  function Fail($message) {
    Write-Host "Install failed: $message" -ForegroundColor Red
    throw "Install failed"
  }

  if ($env:CATCHAT_DESKTOP_COMMIT) {
    if ($env:CATCHAT_DESKTOP_COMMIT -cnotmatch '\A[0-9a-f]{40}\z') { Fail "the update commit must be a full Git commit SHA." }
    $Commit = $env:CATCHAT_DESKTOP_COMMIT
  }
  $Repo = if ($env:CATCHAT_REPO) { $env:CATCHAT_REPO } else { "https://codeload.github.com/msu/catatui/tar.gz/$Commit" }

  $arch = switch ($env:PROCESSOR_ARCHITECTURE) {
    "AMD64" { "x64" }
    "ARM64" { "arm64" }
    default { Fail "CatChat Desktop does not support the CPU type $env:PROCESSOR_ARCHITECTURE." }
  }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("catchat-desktop-" + [Guid]::NewGuid())
  $oldPath = $env:Path
  New-Item -ItemType Directory -Path $App -Force | Out-Null
  $lock = Join-Path $App ".installing"
  try { New-Item -ItemType Directory -Path $lock | Out-Null }
  catch { Fail "another CatChat Desktop install is running." }
  try {
    New-Item -ItemType Directory -Path $tmp | Out-Null
    # 0. Wait for the app and its child processes to release the files before updating.
    function Get-FastProcesses {
      $prefix = [IO.Path]::GetFullPath($App).TrimEnd('\') + '\'
      Get-CimInstance Win32_Process | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
      }
    }
    $running = @(Get-FastProcesses)
    if ($env:CATCHAT_DESKTOP_RELAUNCH -eq "1") {
      for ($i = 0; $running.Count -gt 0 -and $i -lt 5; $i++) {
        Start-Sleep -Seconds 2
        $running = @(Get-FastProcesses)
      }
      if ($running.Count -gt 0) { Fail "close the other CatChat Desktop fast-channel windows before updating." }
    } elseif ($running.Count -gt 0) {
      Write-Host "Closing CatChat Desktop (fast channel)..."
      foreach ($p in $running) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
      Start-Sleep -Seconds 2
    }

    # 1. Node.js. Download it only if the version changed.
    Write-Host "Looking for the newest Node.js ($NodeLine)..."
    $dist = "https://nodejs.org/dist/$NodeLine"
    try { $sums = (Invoke-WebRequest "$dist/SHASUMS256.txt" -UseBasicParsing).Content }
    catch { Fail "cannot get the Node.js file list. Check your network connection." }
    $entry = $sums -split "`n" | Where-Object { $_ -match " (node-(v[\d.]+)-win-$arch\.zip)$" } | Select-Object -First 1
    if (-not $entry) { Fail "no Node.js download for win-$arch." }
    $null = $entry -match "^(\w+)\s+(node-(v[\d.]+)-win-$arch)\.zip$"
    $want = $Matches[1]
    $folder = $Matches[2]
    $version = $Matches[3]
    $nodeDir = Join-Path $App "node"
    $nodeExe = Join-Path $nodeDir "node.exe"
    if ((Test-Path $nodeExe) -and ((& $nodeExe --version) -eq $version)) {
      Write-Host "Node.js $version is already installed."
    } else {
      Write-Host "Downloading Node.js $version..."
      $zip = Join-Path $tmp "node.zip"
      try { Invoke-WebRequest "$dist/$folder.zip" -OutFile $zip -UseBasicParsing }
      catch { Fail "cannot download Node.js. Check your network connection." }
      if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $want) { Fail "the Node.js download is damaged. Run this script again." }
      Expand-Archive $zip -DestinationPath $tmp
      New-Item -ItemType Directory -Force -Path $App | Out-Null
      if (Test-Path $nodeDir) { Remove-Item -Recurse -Force $nodeDir }
      Move-Item (Join-Path $tmp $folder) $nodeDir
    }
    # npm and Vite need node on the PATH. Use npm.cmd, because the default execution policy blocks npm.ps1.
    $npm = Join-Path $nodeDir "npm.cmd"
    $env:Path = "$nodeDir;$env:Path"

    # 2. The CatChat CLI package.
    Write-Host "Downloading CatChat..."
    $tgz = Join-Path $tmp "catchat.tgz"
    try { Invoke-WebRequest $Repo -OutFile $tgz -UseBasicParsing }
    catch { Fail "cannot download CatChat from GitHub. Check your network connection." }
    Write-Host "Installing CatChat CLI..."
    foreach ($d in @("npm", "desktop")) {
      if (-not (Test-Path (Join-Path $App $d)) -and (Test-Path (Join-Path $App "$d.old"))) {
        Rename-Item (Join-Path $App "$d.old") $d
      }
    }
    foreach ($old in @($NewNpm, $NewDesktop, (Join-Path $App "npm.old"), (Join-Path $App "desktop.old"))) { Remove-Retry $old }
    & $npm install --global --prefix $NewNpm --cache (Join-Path $App "npm-cache") --no-fund --no-audit --loglevel=error $tgz
    if ($LASTEXITCODE -ne 0) { Fail "npm cannot install CatChat CLI. Read the npm error above, then run this script again." }
    # $pkg: the place of the package after the swap. root.json names it.
    $pkg = Join-Path $App "npm\node_modules\catchat-cli"
    $newPkg = Join-Path $NewNpm "node_modules\catchat-cli"
    if (-not (Test-Path (Join-Path $newPkg "bin\catchat.js"))) { Fail "CatChat CLI is not in $NewNpm after the install." }
    if (-not (Test-Path (Join-Path $newPkg "node_modules\dugite\git\cmd\git.exe"))) { Fail "the git download of CatChat CLI (dugite) failed. Check that this computer can download from github.com, then run this script again." }

    # 3. The app files: the desktop folder of the same download.
    # The tar.exe of Windows (bsdtar), not a GNU tar from another program on the PATH.
    $src = Join-Path $tmp "src"
    New-Item -ItemType Directory -Path $src | Out-Null
    & (Join-Path $env:SystemRoot "System32\tar.exe") -xzf $tgz -C $src
    if ($LASTEXITCODE -ne 0) { Fail "cannot unpack the CatChat download." }
    $top = Get-ChildItem $src -Directory | Where-Object { Test-Path (Join-Path $_.FullName "desktop\main.ts") } | Select-Object -First 1
    if (-not $top) { Fail "the CatChat download has no desktop folder." }
    Move-Item (Join-Path $top.FullName "desktop") $NewDesktop
    $installer = Get-Item (Join-Path $top.FullName "docs\desktop\install.ps1") -ErrorAction SilentlyContinue
    if ($installer -and -not $installer.PSIsContainer -and -not ($installer.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      $helpers = Join-Path $NewDesktop "fast-installers"
      New-Item -ItemType Directory -Path $helpers -Force | Out-Null
      Copy-Item -LiteralPath $installer.FullName -Destination (Join-Path $helpers "install.ps1")
    }

    # 4. The packages and the build. Electron (about 100 MB) comes from GitHub.
    Push-Location $NewDesktop
    try {
      Write-Host "Installing the CatChat Desktop packages (Electron). This can take some minutes..."
      & $npm install --cache (Join-Path $App "npm-cache") --no-fund --no-audit --loglevel=error
      if ($LASTEXITCODE -ne 0) { Fail "npm cannot install the CatChat Desktop packages. Read the npm error above, then run this script again." }
      # Electron has no postinstall script: it downloads its program on first use, and it unzips with a native
      # module that Windows can refuse to load. So download and unpack Electron here, with the checksum from the
      # Electron package. This makes the same files as the Electron install.js: dist\ and path.txt.
      $epkg = Join-Path $NewDesktop "node_modules\electron"
      $ever = (Get-Content (Join-Path $epkg "package.json") -Raw | ConvertFrom-Json).version
      $ename = "electron-v$ever-win32-$arch.zip"
      $esum = (Get-Content (Join-Path $epkg "checksums.json") -Raw | ConvertFrom-Json).$ename
      if (-not $esum) { Fail "the Electron package has no checksum for $ename." }
      Write-Host "Downloading Electron $ever ($arch)..."
      $ezip = Join-Path $tmp $ename
      try { Invoke-WebRequest "https://github.com/electron/electron/releases/download/v$ever/$ename" -OutFile $ezip -UseBasicParsing }
      catch { Fail "cannot download Electron. Check that this computer can download from github.com, then run this script again." }
      if ((Get-FileHash $ezip -Algorithm SHA256).Hash.ToLower() -ne $esum) { Fail "the Electron download is damaged. Run this script again." }
      $edist = Join-Path $epkg "dist"
      if (Test-Path $edist) { Remove-Item -Recurse -Force $edist }
      Expand-Archive $ezip -DestinationPath $edist
      # No line end: the Electron package reads path.txt as it is.
      [IO.File]::WriteAllText((Join-Path $epkg "path.txt"), "electron.exe")
      Write-Host "Building CatChat Desktop..."
      & $npm run build --silent
      if ($LASTEXITCODE -ne 0) { Fail "the CatChat Desktop build failed. Read the error above." }
    } finally {
      Pop-Location
    }

    # root.json: the app uses the installed CatChat CLI package (bin, src, node_modules), so both have the same version.
    # channel and commit: which build this is (for bug reports).
    Set-Content -Path (Join-Path $NewDesktop "root.json") -Encoding ASCII -Value ('{ "root": ' + (ConvertTo-Json $pkg) + ', "channel": "fast", "commit": "' + $Commit + '" }')

    # The swap. The old version stays in npm.old and desktop.old until both new folders are in place.
    $moved = @()
    $installedNpm = $false
    try {
      foreach ($d in @("npm", "desktop")) {
        $path = Join-Path $App $d
        if (Test-Path $path) { Rename-Item $path "$d.old"; $moved += $d }
      }
      Rename-Item $NewNpm "npm"
      $installedNpm = $true
      Rename-Item $NewDesktop "desktop"
    } catch {
      if ($installedNpm) { Rename-Item (Join-Path $App "npm") "npm.new" -ErrorAction SilentlyContinue }
      foreach ($d in $moved) { if (-not (Test-Path (Join-Path $App $d))) { Rename-Item (Join-Path $App "$d.old") $d -ErrorAction SilentlyContinue } }
      Fail "cannot move the new version in place ($($_.Exception.Message)). Close CatChat Desktop and all File Explorer windows in $App, then run this script again. The old version stays."
    }
    Remove-Item -Recurse -Force (Join-Path $App "npm.old"), (Join-Path $App "desktop.old") -ErrorAction SilentlyContinue

    # 5. The Start menu item. It starts Electron with the app folder.
    $electron = Join-Path $Desktop "node_modules\electron\dist\electron.exe"
    if (-not (Test-Path $electron)) { Fail "Electron is not in $electron. Run this script again." }
    $lnk = Join-Path ([Environment]::GetFolderPath("Programs")) "CatChat Desktop (fast).lnk"
    $shell = New-Object -ComObject WScript.Shell
    $item = $shell.CreateShortcut($lnk)
    $item.TargetPath = $electron
    $item.Arguments = '"' + $Desktop + '"'
    $item.WorkingDirectory = $Desktop
    $item.IconLocation = (Join-Path $Desktop "build\icon.ico")
    $item.Description = "CatChat Desktop, fast channel: the MSU CatChat agent app"
    $item.Save()

    Write-Host ""
    Write-Host "CatChat Desktop (fast channel, $($Commit.Substring(0, 7))) is installed. Open it from the Start menu: CatChat Desktop (fast)."
    # The update button of the app: start the new version.
    if ($env:CATCHAT_DESKTOP_RELAUNCH -eq "1") {
      Write-Host "Starting CatChat Desktop..."
      Start-Process -FilePath $electron -ArgumentList ('"' + $Desktop + '"') -WorkingDirectory $Desktop
    }
  } finally {
    $env:Path = $oldPath
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $lock -Force -ErrorAction SilentlyContinue
  }
}
