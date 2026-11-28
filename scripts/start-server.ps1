# Starts the JF MiniMart server with the settings saved by setup.bat. Start it with start-server.bat.
# Keep this file plain ASCII: Windows PowerShell misreads other characters in scripts.

$ErrorActionPreference = 'Continue'

$Root = Split-Path $PSScriptRoot -Parent
$Backend = Join-Path $Root 'backend'

function Stop-Start($Message) {
    Write-Host ""
    Write-Host $Message -ForegroundColor Red
    exit 1
}

function Test-Port($Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try { $client.Connect('localhost', $Port); return $true }
    catch { return $false }
    finally { $client.Close() }
}

# Settings: the saved file, or the environment variables used before
$saved = Test-Path (Join-Path $Backend 'config\application.properties')
if (-not $saved -and -not ($env:DB_PASSWORD -and $env:JWT_SECRET)) {
    Stop-Start "This computer is not set up yet. Double-click setup.bat first."
}

if (-not ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe')))) {
    $bundled = 'C:\Program Files\Android\Android Studio\jbr'
    if (-not (Test-Path (Join-Path $bundled 'bin\java.exe'))) {
        Stop-Start "Java was not found. Install Android Studio, or set JAVA_HOME."
    }
    $env:JAVA_HOME = $bundled
}

if (-not (Test-Port 3306)) {
    Stop-Start "MySQL is not running. Open the XAMPP Control Panel, click Start next to MySQL, then try again."
}
if (Test-Port 8080) {
    Stop-Start "Something is already using port 8080. The server is probably running in another window."
}

# Let a running emulator reach the server on this computer
$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
if (Test-Path $adb) {
    $emulators = @(& $adb devices | Where-Object { $_ -match '^emulator-\d+\s+device$' } | ForEach-Object { ($_ -split '\s+')[0] })
    foreach ($emulator in $emulators) {
        & $adb -s $emulator reverse tcp:8080 tcp:8080 | Out-Null
        if ($LASTEXITCODE -eq 0) { Write-Host "Connected $emulator to the server." }
    }
    if ($emulators.Count -eq 0) {
        Write-Host "No emulator is running. If you start one later, close this server and start it again,"
        Write-Host "or run: `"$adb`" reverse tcp:8080 tcp:8080"
    }
}

Write-Host ""
Write-Host "Starting the server. It is ready at 'Started JfMartApplicationKt'; the bar staying near 85% is normal."
Write-Host "Admin website: http://localhost:8080   To stop the server, press Ctrl+C or close this window."
Write-Host ""

Set-Location $Backend
& .\gradlew.bat bootRun
exit $LASTEXITCODE
