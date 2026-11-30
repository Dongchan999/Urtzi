$ErrorActionPreference = 'Stop'
$exe = Join-Path (Split-Path -Parent $PSScriptRoot) 'Urtzi.exe'
$key = 'test' + [guid]::NewGuid().ToString('N').Substring(0,10)
function Invoke-NotificationProbe([string]$phase) {
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = $exe
    $info.Arguments = "--notification-test $phase $key"
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.StandardOutputEncoding = [Text.Encoding]::UTF8
    $p = [Diagnostics.Process]::Start($info)
    try {
        $read = $p.StandardOutput.ReadToEndAsync()
        if (!$p.WaitForExit(20000)) { $p.Kill(); throw 'Notification probe timed out' }
        Write-Host $read.Result.Trim()
        return $p.ExitCode
    } finally { $p.Dispose() }
}
$code = Invoke-NotificationProbe 'schedule'
if ($code -ne 0) { exit $code }
Start-Sleep -Seconds 18
exit (Invoke-NotificationProbe 'history')
