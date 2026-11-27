$ErrorActionPreference = 'Stop'
$base = Split-Path -Parent $PSScriptRoot
$os = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
$systemDll = Join-Path ([Environment]::SystemDirectory) 'Chakra.dll'
$reportDir = Join-Path ([IO.Path]::GetTempPath()) ("urtzi-check-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $reportDir | Out-Null
$report = Join-Path $reportDir 'result.txt'
Write-Output ("Windows {0} {1}.{2}" -f $os.DisplayVersion,$os.CurrentBuild,$os.UBR)
if (Test-Path -LiteralPath $systemDll) {
    Write-Output ("Chakra " + (Get-Item -LiteralPath $systemDll).VersionInfo.FileVersion)
} else {
    Write-Output ("System DLL missing: " + $systemDll)
}
$process = Start-Process -FilePath (Join-Path $base 'Urtzi.exe') -ArgumentList @('--self-test','result.txt') -WorkingDirectory $reportDir -WindowStyle Hidden -Wait -PassThru
if (Test-Path -LiteralPath $report) { Get-Content -LiteralPath $report -Encoding UTF8 }
Write-Output ("Results " + $reportDir)
exit $process.ExitCode

