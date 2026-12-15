param(
    [Parameter(Mandatory)] [int] $OwnerId,
    [Parameter(Mandatory)] [int] $LauncherId,
    [Parameter(Mandatory)] [long] $BeforeSpawn,
    [Parameter(Mandatory)] [long] $AfterSpawn
)

$ErrorActionPreference = 'Stop'

# Kill(true) can return before all descendants are stopped. Capture parent IDs
# once, then retain and wait on the handles of the verified descendants.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class ProjectTree {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Entry {
        public int size, usage, id;
        public UIntPtr heap;
        public int module, threads, parent, priority, flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string executable;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern SafeFileHandle CreateToolhelp32Snapshot(int flags, int id);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool Process32FirstW(SafeFileHandle snapshot, ref Entry entry);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool Process32NextW(SafeFileHandle snapshot, ref Entry entry);

    public static Dictionary<int, List<int>> Children() {
        var children = new Dictionary<int, List<int>>();
        using (var snapshot = CreateToolhelp32Snapshot(2, 0)) {
            var entry = new Entry { size = Marshal.SizeOf(typeof(Entry)) };
            if (snapshot.IsInvalid || !Process32FirstW(snapshot, ref entry)) throw new Win32Exception();
            do {
                if (!children.ContainsKey(entry.parent)) children[entry.parent] = new List<int>();
                children[entry.parent].Add(entry.id);
            } while (Process32NextW(snapshot, ref entry));
            if (Marshal.GetLastWin32Error() != 18) throw new Win32Exception();
        }
        return children;
    }
}
'@

function Add-ProjectChildren([Diagnostics.Process] $Parent) {
    if (!$children.ContainsKey($Parent.Id)) { return }
    foreach ($childId in $children[$Parent.Id]) {
        if ($childId -in $PID, $OwnerId, $LauncherId) { continue }
        try {
            $child = [Diagnostics.Process]::GetProcessById($childId)
            $null = $child.Handle
            $created = $child.StartTime.ToUniversalTime()
            if ($created -lt $Parent.StartTime.ToUniversalTime() -or $created -gt $snapshotTime) {
                $child.Dispose()
                continue
            }
        } catch [ArgumentException], [InvalidOperationException] {
            continue
        }
        $tree.Add($child)
        Add-ProjectChildren $child
    }
}

try {
    $launcher = [Diagnostics.Process]::GetProcessById($LauncherId)
} catch [ArgumentException] {
    [Console]::WriteLine('absent')
    exit 0
}

$tree = [Collections.Generic.List[Diagnostics.Process]]::new()
$tree.Add($launcher)
try {
    $null = $launcher.Handle
    $created = [DateTimeOffset]::new($launcher.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()
    $snapshotTime = [DateTime]::UtcNow
    $children = [ProjectTree]::Children()
    if ($launcher.HasExited -or $created -lt $BeforeSpawn -or $created -gt $AfterSpawn -or
        !$children.ContainsKey($OwnerId) -or !$children[$OwnerId].Contains($LauncherId)) {
        [Console]::WriteLine('absent')
        exit 0
    }
    Add-ProjectChildren $launcher
    foreach ($member in $tree) {
        try {
            if (!$member.HasExited) { $member.Kill() }
        } catch {
            if (!$member.HasExited) { throw }
        }
    }
    foreach ($member in $tree) {
        if (!$member.WaitForExit(2500)) { exit 1 }
    }
} finally {
    foreach ($member in $tree) { $member.Dispose() }
}
