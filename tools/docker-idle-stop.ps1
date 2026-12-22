<#
.SYNOPSIS
  Para containers Docker ociosos para liberar o overhead do Docker Desktop/WSL.
.DESCRIPTION
  Seguro por padrao: SEM -Execute e DRY-RUN (so lista, nao para nada).
  Candidato a parar: rodando ha >= IdleMinutes E memoria < 256 MB E nao protegido
  (padrao de -Protect; -IncludeProtected inclui os protegidos como candidatos).
  Nunca derruba o Docker Desktop: so executa "docker stop" em containers.
  Exit codes: 0 = OK, 1 = uso incorreto, 2 = Docker indisponivel.
.EXAMPLE
  .\docker-idle-stop.ps1                # dry-run: lista o que pararia
  .\docker-idle-stop.ps1 -Execute       # para de fato os candidatos
#>
[CmdletBinding()]
param(
    [switch]$Execute,
    [double]$IdleMinutes = 15,
    [string[]]$Protect = @('vessieos-*'),
    [switch]$IncludeProtected
)

$ErrorActionPreference = 'Stop'

# --- Uso incorreto (exit 1) ---
if ($IdleMinutes -le 0) {
    Write-Host "ERRO DE USO: -IdleMinutes deve ser maior que zero (recebido: $IdleMinutes)."
    exit 1
}
if ($null -eq $Protect) { $Protect = @() }

# --- Docker disponivel? (exit 2) ---
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host "ERRO: 'docker' nao encontrado no PATH. Docker indisponivel."
    exit 2
}

function ConvertTo-MB([string]$SizeText) {
    # Ex.: "12.34MiB", "1.5GiB", "512KiB", "0B" -> MB (base 1024)
    if ([string]::IsNullOrWhiteSpace($SizeText)) { return $null }
    $m = [regex]::Match($SizeText.Trim(), '^([\d\.]+)\s*([a-zA-Z]+)$')
    if (-not $m.Success) { return $null }
    $value = [double]$m.Groups[1].Value
    switch ($m.Groups[2].Value) {
        'B'   { return $value / 1048576 }
        'KiB' { return $value / 1024 }
        'MiB' { return $value }
        'GiB' { return $value * 1024 }
        'TiB' { return $value * 1048576 }
        'KB'  { return $value / 1024 }
        'MB'  { return $value }
        'GB'  { return $value * 1024 }
        default { return $null }
    }
}

# --- Containers rodando (docker ps) ---
$psLines = @()
try { $psLines = @(docker ps --format "{{.ID}}`t{{.Names}}" 2>$null) }
catch { $psLines = @() }
if ($LASTEXITCODE -ne 0) {
    Write-Host "ERRO: 'docker ps' falhou (exit $LASTEXITCODE). Docker indisponivel (daemon parado?)."
    exit 2
}
if ($psLines.Count -eq 0) {
    Write-Host "Nenhum container rodando."
    exit 0
}

# --- Memoria por container (docker stats --no-stream) ---
$memByName = @{}
$statsLines = @()
try { $statsLines = @(docker stats --no-stream --format "{{.Name}}`t{{.MemUsage}}" 2>$null) }
catch { $statsLines = @() }
if ($LASTEXITCODE -ne 0) {
    Write-Host "AVISO: 'docker stats --no-stream' falhou; memoria desconhecida sera tratada como MANTIDO."
}
foreach ($line in $statsLines) {
    $parts = $line -split "`t"
    if ($parts.Count -ge 2) {
        $usage = ($parts[1] -split '/')[0].Trim()
        $memByName[$parts[0]] = ConvertTo-MB $usage
    }
}

Write-Host ("Modo: {0}  IdleMinutes: {1}  Protect: [{2}]  IncludeProtected: {3}" -f `
    $(if ($Execute) { 'EXECUTE' } else { 'DRY-RUN (nada sera parado)' }), `
    $IdleMinutes, ($Protect -join ', '), $IncludeProtected)
Write-Host ""

$nowUtc = [datetime]::UtcNow
$candidates = @()
$maintained = @()

foreach ($line in $psLines) {
    $parts = $line -split "`t"
    if ($parts.Count -lt 2) { continue }
    $id   = $parts[0].Trim()
    $name = $parts[1].Trim()

    # Tempo rodando (StartedAt via docker inspect)
    $startedText = ''
    try { $startedText = (docker inspect --format "{{.State.StartedAt}}" $id 2>$null | Select-Object -First 1) }
    catch { $startedText = '' }
    $runtimeMin = $null
    if ($startedText) {
        try { $runtimeMin = ($nowUtc - [datetimeoffset]::Parse($startedText).UtcDateTime).TotalMinutes }
        catch { $runtimeMin = $null }
    }

    $memMB = $null
    if ($memByName.ContainsKey($name)) { $memMB = $memByName[$name] }

    # Protegido?
    $matchedPattern = $null
    foreach ($pattern in $Protect) {
        if ($name -like $pattern) { $matchedPattern = $pattern; break }
    }
    $isProtected = $null -ne $matchedPattern

    # Classificacao (segura: qualquer duvida = MANTIDO)
    if ($isProtected -and -not $IncludeProtected) {
        $maintained += [pscustomobject]@{ Name = $name; Reason = "protegido pela regra '$matchedPattern'" }
    }
    elseif ($null -eq $runtimeMin) {
        $maintained += [pscustomobject]@{ Name = $name; Reason = "StartedAt nao obtido via docker inspect" }
    }
    elseif ($runtimeMin -lt $IdleMinutes) {
        $maintained += [pscustomobject]@{ Name = $name; Reason = ("rodando ha {0:N1} min (< {1} min)" -f $runtimeMin, $IdleMinutes) }
    }
    elseif ($null -eq $memMB) {
        $maintained += [pscustomobject]@{ Name = $name; Reason = "memoria nao obtida via docker stats --no-stream" }
    }
    elseif ($memMB -ge 256) {
        $maintained += [pscustomobject]@{ Name = $name; Reason = ("memoria {0:N1} MB (>= 256 MB)" -f $memMB) }
    }
    else {
        $extra = if ($isProtected) { "; protegido '$matchedPattern' incluido via -IncludeProtected" } else { "" }
        $candidates += [pscustomobject]@{
            Name   = $name
            Reason = ("ocioso: rodando ha {0:N1} min (>= {1} min), memoria {2:N1} MB (< 256 MB){3}" -f $runtimeMin, $IdleMinutes, $memMB, $extra)
        }
    }
}

# --- Saida ---
if ($candidates.Count -gt 0) {
    foreach ($c in $candidates) { Write-Host "PARARIA: $($c.Name) ($($c.Reason))" }
} else {
    Write-Host "PARARIA: (nenhum container candidato)"
}
foreach ($m in $maintained) { Write-Host "PROTEGIDO/MANTIDO: $($m.Name) ($($m.Reason))" }

if (-not $Execute) {
    Write-Host ""
    Write-Host "DRY-RUN: nenhum container foi parado. Use -Execute para parar os candidatos acima."
    exit 0
}

# --- Execucao: docker stop SOMENTE dos candidatos ---
$stopped = 0
foreach ($c in $candidates) {
    docker stop $c.Name 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "PARADO: $($c.Name) ($($c.Reason))"
        $stopped++
    } else {
        Write-Host "FALHA AO PARAR: $($c.Name) (docker stop exit $LASTEXITCODE)"
    }
}

if ($stopped -ge 1) {
    $remaining = @()
    try { $remaining = @(docker ps --format "{{.Names}}" 2>$null) } catch { $remaining = @() }
    if ($LASTEXITCODE -eq 0 -and $remaining.Count -eq 0) {
        Write-Host "# Opcional e manual (NAO executado): nenhum container rodando apos parar $stopped."
        Write-Host "# Para liberar tambem o overhead do Docker Desktop/WSL, rode manualmente se quiser: wsl --shutdown"
    }
}

Write-Host "Concluido: $stopped container(s) parado(s)."
exit 0
