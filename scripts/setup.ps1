# One-time setup for running the JF MiniMart server on this computer. Start it with setup.bat.
# It creates the database and its user only if they are missing, then saves the server's settings in
# backend\config\application.properties, which Git ignores. No data is ever dropped or overwritten.
# Keep this file plain ASCII: Windows PowerShell misreads other characters in scripts.

$ErrorActionPreference = 'Stop'

$Root = Split-Path $PSScriptRoot -Parent
$SettingsFile = Join-Path $Root 'backend\config\application.properties'
$Database = 'jf_mart_db'
$DatabaseUser = 'jfmart_app_user'

function Stop-Setup($Message) {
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

function Find-Mysql {
    $xampp = 'C:\xampp\mysql\bin\mysql.exe'
    if (Test-Path $xampp) { return $xampp }
    foreach ($name in 'mariadb', 'mysql') {
        $found = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($found) { return $found.Source }
    }
    return $null
}

# Runs SQL (sent on standard input) and returns the rows. The password goes through MYSQL_PWD so
# that it never appears on a command line. $LASTEXITCODE tells whether it worked.
function Invoke-Sql($User, $Password, $Sql, [switch]$Quiet) {
    $before = $env:MYSQL_PWD
    $env:MYSQL_PWD = $Password
    $ErrorActionPreference = 'Continue'
    try {
        if ($Quiet) { $Sql | & $script:Mysql -u $User --batch --skip-column-names 2>$null }
        else { $Sql | & $script:Mysql -u $User --batch --skip-column-names }
    }
    finally { $env:MYSQL_PWD = $before }
}

function Read-Hidden($Prompt) {
    $secure = Read-Host $Prompt -AsSecureString
    return (New-Object System.Net.NetworkCredential('', $secure)).Password
}

function Read-NewPassword($Account) {
    while ($true) {
        $first = Read-Hidden "Choose a password for the '$Account' account (8 or more characters)"
        if ($first.Length -lt 8) { Write-Host "Too short."; continue }
        if ($first.Contains('${')) { Write-Host "Please do not use the characters `${ together."; continue }
        if ($first -cne (Read-Hidden "Type it again")) { Write-Host "The two do not match."; continue }
        return $first
    }
}

function New-RandomText($Length) {
    $letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
    $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 1
    $limit = 256 - (256 % $letters.Length) # skip the values that would favour some letters
    $text = New-Object System.Text.StringBuilder
    while ($text.Length -lt $Length) {
        $random.GetBytes($bytes)
        if ($bytes[0] -lt $limit) { [void]$text.Append($letters[$bytes[0] % $letters.Length]) }
    }
    $random.Dispose()
    return $text.ToString()
}

# Writes a value the way Java .properties files expect it
function ConvertTo-PropertyValue($Value) {
    $text = New-Object System.Text.StringBuilder
    foreach ($character in $Value.ToCharArray()) {
        $code = [int]$character
        if ($character -eq '\') { [void]$text.Append('\\') }
        elseif ($character -eq ' ' -and $text.Length -eq 0) { [void]$text.Append('\ ') }
        elseif ($code -lt 32 -or $code -gt 126) { [void]$text.AppendFormat('\u{0:x4}', $code) }
        else { [void]$text.Append($character) }
    }
    return $text.ToString()
}

# The value of one setting in a saved file, or $null
function Read-SavedSetting($Path, $Key) {
    if (-not (Test-Path $Path)) { return $null }
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        if ($line.StartsWith("$Key=")) {
            return [regex]::Replace($line.Substring($Key.Length + 1), '\\(u[0-9a-fA-F]{4}|.)', {
                    param($match)
                    $escape = $match.Groups[1].Value
                    if ($escape.Length -eq 5) { [string][char][Convert]::ToInt32($escape.Substring(1), 16) } else { $escape }
                })
        }
    }
    return $null
}

function Save-Settings($Path, $Settings) {
    $lines = @(
        '# Server settings for THIS computer, made by setup.bat. Contains passwords: do not share or upload it.',
        '# The admin and courier passwords are only used to create those accounts on the first start;',
        '# you can delete their two lines afterwards.'
    )
    foreach ($key in $Settings.Keys) { $lines += "$key=" + (ConvertTo-PropertyValue $Settings[$key]) }
    $folder = Split-Path $Path -Parent
    if (-not (Test-Path $folder)) { [void](New-Item -ItemType Directory -Path $folder) }
    # Without a byte order mark, which would become part of the first line
    [System.IO.File]::WriteAllLines($Path, [string[]]$lines, (New-Object System.Text.UTF8Encoding($false)))
}

function Save-ServerSettings {
    $script:Mysql = Find-Mysql
    if (-not $script:Mysql) { Stop-Setup "MySQL was not found. Install XAMPP, then run setup again." }
    if (-not (Test-Port 3306)) { Stop-Setup "MySQL is not running. Open the XAMPP Control Panel, click Start next to MySQL, then run setup again." }

    # The database administrator: XAMPP's root has no password unless someone set one
    $rootPassword = ''
    Invoke-Sql 'root' $rootPassword 'SELECT 1;' -Quiet | Out-Null
    if ($LASTEXITCODE -ne 0) {
        $rootPassword = Read-Hidden "Password of the MySQL 'root' user"
        Invoke-Sql 'root' $rootPassword 'SELECT 1;' | Out-Null
        if ($LASTEXITCODE -ne 0) { Stop-Setup "Could not sign in to MySQL as root." }
    }

    Invoke-Sql 'root' $rootPassword "CREATE DATABASE IF NOT EXISTS $Database CHARACTER SET utf8mb4;" | Out-Null
    if ($LASTEXITCODE -ne 0) { Stop-Setup "Could not create the database." }

    $userCount = Invoke-Sql 'root' $rootPassword "SELECT COUNT(*) FROM mysql.user WHERE User='$DatabaseUser' AND Host='localhost';"
    if ($LASTEXITCODE -ne 0) { Stop-Setup "Could not read the list of database users." }

    if ([int]$userCount -eq 0) {
        $databasePassword = New-RandomText 32
        $sql = "CREATE USER '$DatabaseUser'@'localhost' IDENTIFIED BY '$databasePassword';" +
            "GRANT ALL PRIVILEGES ON $Database.* TO '$DatabaseUser'@'localhost'; FLUSH PRIVILEGES;"
        Invoke-Sql 'root' $rootPassword $sql | Out-Null
        if ($LASTEXITCODE -ne 0) { Stop-Setup "Could not create the database user." }
        Write-Host "Created the database user '$DatabaseUser'."
    }
    else {
        Write-Host "The database user '$DatabaseUser' already exists, so its password is not changed."
        $databasePassword = $null
        # Settings saved earlier may already hold the right password
        $savedPassword = Read-SavedSetting $SettingsFile 'spring.datasource.password'
        if ($savedPassword) {
            Invoke-Sql $DatabaseUser $savedPassword "USE $Database;" -Quiet | Out-Null
            if ($LASTEXITCODE -eq 0) { $databasePassword = $savedPassword }
        }
        for ($try = 1; $try -le 3 -and $null -eq $databasePassword; $try++) {
            $typed = Read-Hidden "Password of '$DatabaseUser' (the one you used for DB_PASSWORD)"
            if ($typed.Contains('${')) { Stop-Setup "This password contains the characters `${ together, which the settings file cannot hold. Change it in MySQL first." }
            Invoke-Sql $DatabaseUser $typed "USE $Database;" -Quiet | Out-Null
            if ($LASTEXITCODE -eq 0) { $databasePassword = $typed }
            else { Write-Host "That password did not work." }
        }
        if ($null -eq $databasePassword) {
            Stop-Setup "Setup stopped. If the password is forgotten, see 'Troubleshooting' in README.md."
        }
    }

    $settings = [ordered]@{
        'spring.datasource.username' = $DatabaseUser
        'spring.datasource.password' = $databasePassword
        'jfmart.jwt.secret'          = New-RandomText 48
    }

    # Account passwords are only needed while the account does not exist yet
    $hasTable = Invoke-Sql 'root' $rootPassword "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='$Database' AND TABLE_NAME='users';"
    foreach ($account in @(
            @{ Name = 'admin'; Role = 'ROLE_ADMIN'; Key = 'jfmart.bootstrap.admin-password' },
            @{ Name = 'courier'; Role = 'ROLE_DELIVERY'; Key = 'jfmart.bootstrap.courier-password' })) {
        $exists = 0
        if ([int]$hasTable -gt 0) {
            $exists = [int](Invoke-Sql 'root' $rootPassword "SELECT COUNT(*) FROM $Database.users WHERE role='$($account.Role)';")
        }
        if ($exists -gt 0) { Write-Host "The $($account.Name) account already exists. Its password stays as it is." }
        else { $settings[$account.Key] = Read-NewPassword $account.Name }
    }

    Save-Settings $SettingsFile $settings
    Write-Host "Saved the settings to $SettingsFile" -ForegroundColor Green
}

function Install-Forecasting {
    $folder = Join-Path $Root 'forecasting'
    $venvPython = Join-Path $folder '.venv\Scripts\python.exe'
    if (Test-Path $venvPython) {
        Write-Host "Forecasting is already set up."
        return
    }
    $usable = $false
    if (Get-Command python -CommandType Application -ErrorAction SilentlyContinue) {
        $ErrorActionPreference = 'Continue'
        $answer = & python -c "import sys; print(sys.version_info >= (3, 12))" 2>$null
        $usable = "$answer" -eq 'True'
    }
    if (-not $usable) {
        Write-Host "Python 3.12 or newer was not found, so the demand forecast is skipped. Everything else works."
        return
    }
    if ((Read-Host "Set up the demand forecast too? It downloads Python packages. (Y/n)") -match '^[nN]') { return }

    $ErrorActionPreference = 'Continue'
    & python -m venv (Join-Path $folder '.venv')
    if ($LASTEXITCODE -eq 0) { & $venvPython -m pip install -r (Join-Path $folder 'requirements.txt') }
    if ($LASTEXITCODE -eq 0) { Write-Host "Forecasting is set up." -ForegroundColor Green }
    else {
        Write-Host "The forecast setup failed (see above). Delete forecasting\.venv and run setup again." -ForegroundColor Yellow
    }
}

Write-Host "JF MiniMart setup"
Write-Host ""

if (-not (Test-Path 'C:\Program Files\Android\Android Studio\jbr\bin\java.exe') -and -not $env:JAVA_HOME) {
    Write-Host "Warning: Java was not found. Install Android Studio, which includes it." -ForegroundColor Yellow
}

$replace = $true
if (Test-Path $SettingsFile) {
    $replace = (Read-Host "Settings are already saved on this computer. Replace them? (y/N)") -match '^[yY]'
}
if ($replace) { Save-ServerSettings }

Install-Forecasting

Write-Host ""
Write-Host "Done. Double-click start-server.bat to run the server." -ForegroundColor Green
