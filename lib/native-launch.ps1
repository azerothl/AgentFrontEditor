param(
    [int] $LauncherId,
    [long] $BeforeSpawn,
    [long] $AfterSpawn
)

$ErrorActionPreference = 'Stop'
$session = [Diagnostics.Process]::GetCurrentProcess().SessionId

function Get-ProjectProcesses {
    foreach ($candidate in [Diagnostics.Process]::GetProcessesByName($env:AFE_PROJECT_PROCESS)) {
        try {
            if ($candidate.Id -ne $PID -and $candidate.SessionId -eq $session) { $candidate }
        } catch [InvalidOperationException] {
            # The process exited while being inspected.
        }
    }
}

# Verify the chain of parent PIDs and creation times before associating a new window.
function Test-LauncherAncestor([int] $ProcessId, [long] $StartTime) {
    $latest = $StartTime
    for ($i = 0; $i -lt 32 -and $ProcessId -gt 0; $i++) {
        $entry = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$ProcessId" -Property ProcessId,ParentProcessId,CreationDate
        if (!$entry -or !$entry.CreationDate) { return $false }
        $created = [DateTimeOffset]::new($entry.CreationDate.ToUniversalTime()).ToUnixTimeMilliseconds()
        if ($created -lt $BeforeSpawn -or $created -gt $latest) { return $false }
        if ($ProcessId -eq $LauncherId) { return $created -le $AfterSpawn }
        $latest = $created
        $ProcessId = $entry.ParentProcessId
    }
    return $false
}

if (!$LauncherId) {
    $result = @{ running = @(Get-ProjectProcesses).Count -gt 0 }
} else {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $result = @{ timeout = $true }
    while ($timer.ElapsedMilliseconds -lt 30000) {
        $visible = @(Get-ProjectProcesses | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })
        if ($visible.Count) {
            $result = @{ unconfirmed = $true }
            if ($visible.Count -eq 1) {
                try {
                    $candidate = $visible[0]
                    $start = [DateTimeOffset]::new($candidate.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()
                    if (Test-LauncherAncestor $candidate.Id $start) {
                        $result = @{ processId = $candidate.Id; processStartTime = $start }
                    }
                } catch {
                    # The process exited or Windows cannot confirm its ancestry.
                }
            }
            break
        }
        Start-Sleep -Milliseconds 250
    }
}
[Console]::WriteLine((ConvertTo-Json -InputObject $result -Compress))
