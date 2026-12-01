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
# Build first when Urtzi.exe is missing or older than any source it is built from, so the
# test never runs a stale binary (the self-test checks the code in src\ and engine\).
$exe = Join-Path $base 'Urtzi.exe'
$sources = @(Get-ChildItem -LiteralPath (Join-Path $base 'src') -Filter '*.cs') + @(Get-ChildItem -LiteralPath (Join-Path $base 'engine') -Filter '*.js') + @(Get-Item -LiteralPath (Join-Path $base 'build.ps1'))
$sources += Get-Item -LiteralPath (Join-Path $base 'examples/first-light.html')
$sources += Get-ChildItem -LiteralPath (Join-Path $base 'assets') -File
$newest = ($sources | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1).LastWriteTimeUtc
if (!(Test-Path -LiteralPath $exe) -or (Get-Item -LiteralPath $exe).LastWriteTimeUtc -lt $newest) {
    Write-Output 'Building Urtzi.exe (missing or older than the sources) ...'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $base 'build.ps1')
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $exe)) { Write-Output 'BUILD FAILED - see the compiler messages above'; exit 2 }
}
Write-Output ("Urtzi.exe " + (Get-Item -LiteralPath $exe).LastWriteTime.ToString('yyyy-MM-dd HH:mm') + " · " + (Get-Item -LiteralPath $exe).Length + " bytes")
$process = Start-Process -FilePath (Join-Path $base 'Urtzi.exe') -ArgumentList @('--self-test','result.txt') -WorkingDirectory $reportDir -WindowStyle Hidden -Wait -PassThru
if (Test-Path -LiteralPath $report) { Get-Content -LiteralPath $report -Encoding UTF8 }
Write-Output ("Results " + $reportDir)
exit $process.ExitCode

