# SmartTheater PostgreSQL Backup & Restore Utility (Windows PowerShell)
# Usage:
#   .\backup_restore.ps1 -Action backup
#   .\backup_restore.ps1 -Action restore -BackupFile ".\backups\smarttheater_20270101_020000.sql"
param(
    [ValidateSet("backup", "restore")]
    [string]$Action = "backup",
    [string]$Container = "smarttheater-db-1",
    [string]$DbUser = "postgres",
    [string]$DbName = "smarttheater",
    [string]$BackupFile = ""
)

$BackupDir = Join-Path $PSScriptRoot "..\backups"
if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir | Out-Null }

if ($Action -eq "backup") {
    $Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
    $Out = Join-Path $BackupDir "smarttheater_$Stamp.sql"
    Write-Host "Creating PostgreSQL backup at $Out ..."
    docker exec $Container pg_dump -U $DbUser -d $DbName --clean --if-exists | Set-Content -Path $Out -Encoding UTF8
    if ($LASTEXITCODE -eq 0) {
        Write-Host "[OK] Backup saved: $Out"
    } else {
        Write-Error "pg_dump failed. Verify Docker container '$Container' is running."
    }
} else {
    if (-not $BackupFile -or -not (Test-Path $BackupFile)) {
        Write-Error "Specify a valid -BackupFile path to restore."
        exit 1
    }
    Write-Host "Restoring $DbName from $BackupFile ..."
    Get-Content -Path $BackupFile -Raw | docker exec -i $Container psql -U $DbUser -d $DbName
    if ($LASTEXITCODE -eq 0) {
        Write-Host "[OK] Database restored from $BackupFile"
    } else {
        Write-Error "Restore failed."
    }
}
