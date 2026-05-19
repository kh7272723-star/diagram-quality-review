param(
    [string]$DestinationRoot = "$env:USERPROFILE\.codex\skills",
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$sourceDir = Split-Path -Parent $PSCommandPath
$destinationDir = Join-Path $DestinationRoot 'diagram-quality-review'

if (-not (Test-Path $sourceDir)) {
    throw "Source skill directory not found: $sourceDir"
}

if (-not (Test-Path $DestinationRoot)) {
    New-Item -ItemType Directory -Path $DestinationRoot -Force | Out-Null
}

if (Test-Path $destinationDir) {
    if (-not $Force) {
        throw "Destination already exists: $destinationDir. Re-run with -Force to overwrite it."
    }

    Remove-Item -Path $destinationDir -Recurse -Force
}

Copy-Item -Path $sourceDir -Destination $destinationDir -Recurse -Force

Write-Output "Installed diagram-quality-review skill to: $destinationDir"
$global:LASTEXITCODE = 0
