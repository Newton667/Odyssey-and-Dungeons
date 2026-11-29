@echo off
setlocal enabledelayedexpansion
title OND Launcher
set "REPO_URL=https://github.com/Newton667/Odyssey-and-Dungeons.git"
if defined OND_REPO_URL set "REPO_URL=%OND_REPO_URL%"
echo.
echo  ========================================
echo    OND - Odyssey and Dragons
echo    Your Local DnD Companion
echo  ========================================
echo.

:: --- Started on Linux through Wine? -----------------
:: Double-clicking this file on Linux can open it with Wine. Wine has no Node.js or Git of its
:: own and, started that way, no keyboard either - "press any key" returns at once. This launcher
:: used to loop on that, opening the Node.js download page several times a second.
:: Hand over to the Linux launcher (start.sh) instead.
set "CLONE_TRIES=0"
set "ON_WINE="
if defined WINEPREFIX set "ON_WINE=1"
if defined WINELOADER set "ON_WINE=1"
reg query "HKCU\Software\Wine" >nul 2>nul
if not errorlevel 1 set "ON_WINE=1"
if not defined ON_WINE goto NOT_WINE
echo  This is the Windows launcher, but it was started on Linux through Wine.
if not exist "%~dp0start.sh" goto WINE_MANUAL
echo  Starting the Linux launcher instead: start.sh
:: /D sets the folder and start.sh is named bare: Wine hands quote marks to a Linux program as
:: part of the argument, so a quoted full path is "not found" and an unquoted one breaks on a
:: space. (The dot after %~dp0 keeps its trailing backslash from swallowing the closing quote.)
start /D "%~dp0." /unix /bin/bash start.sh
exit /b 0
:WINE_MANUAL
echo  On Linux, run start.sh (or OND.desktop) from this folder instead of start.bat.
exit /b 1
:NOT_WINE

:START
:: --- Check Node.js ----------------------------------
:: The download page is opened ONCE, and the check gives up after a few tries: whatever happens
:: to "press any key", this can never turn into a stream of browser windows.
set "NODE_TRIES=0"
:CHECK_NODE
call :FIND_NODE
if not errorlevel 1 goto NODE_OK
set /a NODE_TRIES+=1
if !NODE_TRIES! gtr 8 goto GIVE_UP
if !NODE_TRIES! gtr 1 goto NODE_AGAIN
echo  [SETUP] Node.js is not installed.
echo  Opening download page...
start "" "https://nodejs.org/en/download"
goto NODE_WAIT
:NODE_AGAIN
echo  Node.js still not found.
echo  If you have just installed it, close this window and run start.bat again:
echo  a window that was already open cannot see a program installed after it started.
:NODE_WAIT
echo.
echo  Install Node.js LTS, then press any key to continue.
pause >nul
echo.
goto CHECK_NODE
:NODE_OK

:: --- Check Git --------------------------------------
set "GIT_TRIES=0"
:CHECK_GIT
call :FIND_GIT
if not errorlevel 1 goto GIT_OK
set /a GIT_TRIES+=1
if !GIT_TRIES! gtr 8 goto GIVE_UP
if !GIT_TRIES! gtr 1 goto GIT_AGAIN
echo  [SETUP] Git is not installed.
echo  Opening download page...
start "" "https://git-scm.com/downloads"
goto GIT_WAIT
:GIT_AGAIN
echo  Git still not found.
echo  If you have just installed it, close this window and run start.bat again.
:GIT_WAIT
echo.
echo  Install Git with default settings, then press any key to continue.
pause >nul
echo.
goto CHECK_GIT
:GIT_OK

:: --- Check if app files exist -----------------------
cd /d "%~dp0"
if exist "%~dp0client" goto APP_PRESENT
if exist "%~dp0server" goto APP_PRESENT
if exist "%~dp0OND-App\client" goto HANDOFF
echo  [SETUP] App files not found. Downloading...
echo.
git clone "!REPO_URL!" "%~dp0OND-App"
if !ERRORLEVEL! equ 0 goto HANDOFF
echo.
echo  [ERROR] Download failed. Check your internet.
set /a CLONE_TRIES+=1
if !CLONE_TRIES! gtr 8 goto GIVE_UP_CLONE
echo  Press any key to retry...
pause >nul
goto START
:HANDOFF
if not exist "%~dp0OND-App\start.bat" copy "%~f0" "%~dp0OND-App\start.bat" >nul 2>nul
echo.
echo  Launching the app from OND-App...
start "OND Launcher" /D "%~dp0OND-App" "%~dp0OND-App\start.bat"
:DELETE_ME
echo.
echo  ========================================
echo    The app has been downloaded to:
echo    %~dp0OND-App
echo.
echo    You can delete this start.bat now.
echo    From now on, run OND-App\start.bat
echo.
echo    (Close this window when you're done.)
echo  ========================================
timeout /t 3 /nobreak >nul
goto DELETE_ME
:APP_PRESENT

:: --- Mark directory as safe for git ----------------
cd /d "%~dp0"
git config --global --add safe.directory "%cd:\=/%"  >nul 2>nul

:: --- Init git if needed -----------------------------
git rev-parse --git-dir >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo  [SETUP] Setting up auto-updates...
    git init >nul 2>nul
    git remote add origin https://github.com/Newton667/Odyssey-and-Dungeons.git >nul 2>nul
    git fetch origin main >nul 2>nul
    git reset --mixed origin/main >nul 2>nul
    git branch -M main >nul 2>nul
    git branch --set-upstream-to=origin/main main >nul 2>nul
    echo  Done. Auto-updates enabled.
    echo.
)

:: --- Check for updates ------------------------------
:: Only offer an update when HEAD is strictly BEHIND origin/main. When HEAD is ahead or has
:: diverged, `git reset --hard origin/main` would silently drop local commits that are not on
:: GitHub. Each check sits on its own line with goto labels, so ERRORLEVEL is read at run time.
echo  [1/4] Checking for updates...
git fetch origin main >nul 2>nul
set "LOCAL="
set "REMOTE="
set "BEHIND=0"
for /f %%i in ('git rev-parse --verify --quiet HEAD 2^>nul') do set LOCAL=%%i
for /f %%i in ('git rev-parse --verify --quiet origin/main 2^>nul') do set REMOTE=%%i
if "!LOCAL!"=="" goto UPDATE_NONE
if "!REMOTE!"=="" goto UPDATE_NONE
if "!LOCAL!"=="!REMOTE!" goto UPDATE_NONE
git merge-base --is-ancestor HEAD origin/main >nul 2>nul
if !ERRORLEVEL! neq 0 goto UPDATE_LOCAL_COMMITS
for /f %%i in ('git rev-list --count HEAD..origin/main 2^>nul') do set BEHIND=%%i
if !BEHIND! gtr 0 goto UPDATE_OFFER
:UPDATE_LOCAL_COMMITS
echo  [UPDATE] Skipped: this folder has local commits that are not on GitHub.
goto UPDATE_DONE
:UPDATE_NONE
echo  Already up to date.
goto UPDATE_DONE
:UPDATE_OFFER
echo  [UPDATE] New version available!
echo.
set "DOUPDATE="
set /p DOUPDATE="  Do you want to update? (y/n): "
if /i "!DOUPDATE!"=="y" (
    git reset --hard origin/main >nul 2>nul
    git pull origin main
    :: The update just rewrote THIS file. cmd.exe resumes a running .bat by byte offset, so
    :: continuing here would execute whatever now sits at the old offset. Relaunch the fresh
    :: file from the top and let this window close instead.
    echo.
    echo  Updated. Restarting the launcher...
    start "OND Launcher" /D "%~dp0" "%~f0"
    exit
)
:UPDATE_DONE

:: --- Install dependencies ---------------------------
echo.
echo  [2/4] Installing dependencies...
call node "%~dp0scripts\ensure-deps.js"
if !ERRORLEVEL! neq 0 (
    echo  [ERROR] Dependency install failed. See messages above.
    pause
    exit /b 1
)
echo  Dependencies ready.

:: --- Start server -----------------------------------
echo.
echo  [3/4] Starting backend server...
start "OND Server" cmd /k "cd /d "%~dp0server" && node server.js"
timeout /t 2 >nul

:: --- Start client -----------------------------------
echo  [4/4] Starting frontend...
start "OND Client" cmd /k "cd /d "%~dp0client" && npx vite"
timeout /t 5 >nul

:: --- Open browser -----------------------------------
start "" "http://localhost:5173"
echo.
echo  ========================================
echo    OND is running!
echo    Frontend: http://localhost:5173
echo    Backend:  http://localhost:3001
echo  ========================================
echo.
echo  Close this window anytime.
echo  The app runs in the other windows.
echo.
echo  Press any key to exit this launcher...
pause >nul
exit /b 0

:: =====================================================
:: Subroutines (reached only by CALL / GOTO)
:: =====================================================

:GIVE_UP
echo.
echo  [SETUP] Still missing after several tries. Stopping here.
echo  Install Node.js LTS (https://nodejs.org/en/download) and Git
echo  (https://git-scm.com/downloads), then close this window and run start.bat again.
echo.
pause
exit /b 1

:GIVE_UP_CLONE
echo  Giving up after several tries. Check your internet connection, then run start.bat again.
echo.
pause
exit /b 1

:: Is Node.js usable? A window keeps the PATH it was opened with, so an install made a minute
:: ago is invisible to it. Look where the installers put Node.js and add that folder for this
:: run. Errorlevel 0 = found.
:FIND_NODE
where node >nul 2>nul
if not errorlevel 1 exit /b 0
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
if exist "%ProgramW6432%\nodejs\node.exe" set "PATH=%ProgramW6432%\nodejs;%PATH%"
if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
if exist "%NVM_SYMLINK%\node.exe" set "PATH=%NVM_SYMLINK%;%PATH%"
where node >nul 2>nul
if errorlevel 1 exit /b 1
exit /b 0

:FIND_GIT
where git >nul 2>nul
if not errorlevel 1 exit /b 0
if exist "%ProgramFiles%\Git\cmd\git.exe" set "PATH=%ProgramFiles%\Git\cmd;%PATH%"
if exist "%ProgramW6432%\Git\cmd\git.exe" set "PATH=%ProgramW6432%\Git\cmd;%PATH%"
if exist "%LOCALAPPDATA%\Programs\Git\cmd\git.exe" set "PATH=%LOCALAPPDATA%\Programs\Git\cmd;%PATH%"
where git >nul 2>nul
if errorlevel 1 exit /b 1
exit /b 0
