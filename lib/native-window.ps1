param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('list', 'snapshot')]
    [string] $Action,
    [string] $WindowId,
    [string] $ExpectedProcessId,
    [string] $ExpectedProcessStartTime
)

$ErrorActionPreference = 'Stop'
$encoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $encoding

try {
    Add-Type -AssemblyName System.Drawing, WindowsBase, UIAutomationClient, UIAutomationTypes
    $assemblyPaths = @(
        [System.Drawing.Bitmap].Assembly.Location
        [System.Windows.Rect].Assembly.Location
        [System.Windows.Automation.AutomationElement].Assembly.Location
        [System.Windows.Automation.ControlType].Assembly.Location
        [System.Diagnostics.Process].Assembly.Location
        [System.Linq.Enumerable].Assembly.Location
    ) | Sort-Object -Unique
    $source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'native-window.cs'), $encoding)
    Add-Type -TypeDefinition $source -ReferencedAssemblies $assemblyPaths

    if ($Action -eq 'list') {
        $result = [FrontEditor.NativeWindow]::List()
    } else {
        $result = [FrontEditor.NativeWindow]::Snapshot($WindowId, $ExpectedProcessId, $ExpectedProcessStartTime)
    }

    [Console]::WriteLine((ConvertTo-Json -InputObject $result -Depth 7 -Compress))
    if ($result.error) { exit 1 }
} catch {
    $result = @{
        code = 'unavailable'
        error = 'Session Windows non disponible pour cette inspection.'
    }
    [Console]::WriteLine((ConvertTo-Json -InputObject $result -Depth 2 -Compress))
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
