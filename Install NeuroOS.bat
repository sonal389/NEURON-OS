@echo off
title Installing Neuron 2.8 Aatvan
rem Double-click this file on any Windows 10 or 11 computer. It downloads the whole project from GitHub, builds NeuroOS.exe
rem on this computer, and adds it as an app: Start menu, desktop, and "Installed apps" for removing it again.
rem Nothing has to be installed first, and it needs no administrator rights.
set "NEURO_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:NEURO_SELF); Invoke-Expression $t.Substring($t.IndexOf('#'+'START')+6)"
if errorlevel 1 echo.& echo   Something went wrong. The reason is above. You can run this file again.
echo.
pause
exit /b

#START
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 } catch { }
$repo = 'sonal389/NEURON-OS'; $node = 'v26.13.1'; $nodeSha = 'e2edda75bfb089654705cf65a13b58933bfd5f57148e8ebda916f58a2474f1f7'
$home1 = Join-Path $env:LOCALAPPDATA 'Programs\NeuroOS'; $project = Join-Path $home1 'project'; $exe = Join-Path $home1 'NeuroOS.exe'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('neuro-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
function Step($n, $t) { Write-Host ''; Write-Host "  $n of 4  $t" -ForegroundColor Magenta }
function Run($file, $list) { & $file @list; if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($file)) stopped with code $LASTEXITCODE" } }
$ok = $false
try {
  Write-Host ''; Write-Host '  Neuron 2.8 Aatvan' -ForegroundColor White; Write-Host '  This takes a few minutes and downloads about 180 MB.'
  New-Item -ItemType Directory -Force -Path $tmp, $home1 | Out-Null

  Step 1 'Getting the whole project from GitHub'
  $zip = Join-Path $tmp 'project.zip'; Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/$repo/zip/refs/heads/main" -OutFile $zip
  Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $tmp 'p') -Force
  $new = Get-ChildItem (Join-Path $tmp 'p') -Directory | Select-Object -First 1
  if (-not $new -or -not (Test-Path (Join-Path $new.FullName 'windows/build.mjs'))) { throw 'The project on GitHub is not complete yet. Try again later.' }
  if (Test-Path $project) { Remove-Item -LiteralPath $project -Recurse -Force }
  Move-Item -LiteralPath $new.FullName -Destination $project

  Step 2 'Getting the tools that build the app'
  $nz = Join-Path $tmp 'node.zip'; Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$node/node-$node-win-x64.zip" -OutFile $nz
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $nz).Hash -ne $nodeSha) { throw 'The download was damaged. Run this file again.' }
  Expand-Archive -LiteralPath $nz -DestinationPath $tmp -Force
  $nd = Join-Path $tmp "node-$node-win-x64"; $env:PATH = $nd + [IO.Path]::PathSeparator + $env:PATH
  $cache = Join-Path $project 'dist/.build'; New-Item -ItemType Directory -Force -Path $cache | Out-Null
  Copy-Item -LiteralPath (Join-Path $nd 'node.exe') -Destination (Join-Path $cache "node-$node.exe")

  Step 3 'Building NeuroOS.exe'
  Run (Join-Path $nd 'node.exe') @((Join-Path $project 'windows/build.mjs'))
  Get-Process -Name 'NeuroOS' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Stop-Process -Force; Start-Sleep -Milliseconds 800
  Move-Item -LiteralPath (Join-Path $project 'dist/NeuroOS.exe') -Destination $exe -Force
  Remove-Item -LiteralPath $cache -Recurse -Force

  Step 4 'Adding it to Windows'
  $sh = New-Object -ComObject WScript.Shell
  foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) { $l = $sh.CreateShortcut((Join-Path $dir 'NeuroOS.lnk')); $l.TargetPath = $exe; $l.WorkingDirectory = $home1; $l.IconLocation = "$exe,0"; $l.Description = 'Your second brain'; $l.Save() }
  $un = Join-Path $home1 'Uninstall.ps1'
  Set-Content -LiteralPath $un -Encoding UTF8 -Value @'
$d = Split-Path -Parent $MyInvocation.MyCommand.Path
Get-Process -Name 'NeuroOS' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$d\*" } | Stop-Process -Force
Start-Sleep -Seconds 1
foreach ($p in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) { Remove-Item -LiteralPath (Join-Path $p 'NeuroOS.lnk') -ErrorAction SilentlyContinue }
Remove-Item -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NeuroOS' -Recurse -ErrorAction SilentlyContinue
foreach ($f in 'NeuroOS.exe', 'project', 'Uninstall.ps1') { Remove-Item -LiteralPath (Join-Path $d $f) -Recurse -Force -ErrorAction SilentlyContinue }
# Your brain stays in %LOCALAPPDATA%\NeuroOS. Delete that folder yourself if you no longer want it.
'@
  $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NeuroOS'; New-Item -Path $key -Force | Out-Null
  $info = @{ DisplayName = 'NeuroOS'; DisplayVersion = '2.8'; Publisher = 'NeuroOS'; DisplayIcon = $exe; InstallLocation = $home1; UninstallString = "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$un`"" }
  foreach ($k in $info.Keys) { Set-ItemProperty -Path $key -Name $k -Value $info[$k] }
  foreach ($k in 'NoModify', 'NoRepair') { Set-ItemProperty -Path $key -Name $k -Value 1 -Type DWord }

  Write-Host ''; Write-Host '  Done. NeuroOS is on your desktop and in the Start menu, and it is opening now.' -ForegroundColor Green
  Start-Process -FilePath $exe; $ok = $true
} catch { Write-Host ''; Write-Host "  $($_.Exception.Message)" -ForegroundColor Red }
finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
if (-not $ok) { exit 1 }
