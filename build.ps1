$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
if (!(Test-Path (Join-Path $framework 'csc.exe'))) {
    $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
}
Push-Location $PSScriptRoot
try {
    # Urtzi.Mcp.exe embeds only mcp/desktop.cjs (the rest is read from cli/, engine/, mcp/ next to it),
    # so it is rebuilt when that file is newer than the exe.
    $sea = 'Urtzi.Mcp.exe'
    if (!(Test-Path $sea) -or ((Get-Item 'mcp/desktop.cjs').LastWriteTime -gt (Get-Item $sea).LastWriteTime)) {
        if (Test-Path $sea) { Remove-Item $sea }
        node --build-sea=mcp/sea.json; if ($LASTEXITCODE) { throw "MCP build failed" }
    }
    $refs = @('PresentationCore','PresentationFramework','WindowsBase','UIAutomationTypes','UIAutomationProvider') | ForEach-Object {
        '/reference:' + (Join-Path $framework "WPF\$_.dll")
    }
    $files = Get-ChildItem -LiteralPath src -Filter '*.cs' | ForEach-Object FullName
    $refs += @('Windows.Foundation','Windows.Storage','Windows.Graphics','Windows.Data') | ForEach-Object {
        '/reference:' + (Join-Path $env:WINDIR "System32\WinMetadata\$_.winmd")
    }
    $refs += @('/reference:System.Runtime.dll','/reference:System.Runtime.WindowsRuntime.dll','/reference:System.Runtime.InteropServices.WindowsRuntime.dll')
    & (Join-Path $framework 'csc.exe') /nologo /target:winexe /platform:anycpu /optimize+ /codepage:65001 /out:Urtzi.exe /reference:System.Windows.Forms.DataVisualization.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Xml.Linq.dll /reference:System.Xaml.dll /reference:System.Web.Extensions.dll /reference:System.Net.Http.dll /reference:System.Security.dll @refs /resource:engine\urtzi-engine.js,urtzi-engine.js /resource:engine\urtzi-chart.js,urtzi-chart.js /resource:engine\word-pages.js,word-pages.js /resource:engine\start-page.js,start-page.js /resource:engine\urtzi-edit.js,urtzi-edit.js /resource:engine\native-edit.js,native-edit.js /resource:engine\native-document.js,native-document.js /resource:engine\memory-board.js,memory-board.js /resource:engine\settings-page.js,settings-page.js /resource:examples\first-light.html,first-light.html @files
    if ($LASTEXITCODE -ne 0) { throw 'Compile failed' }
} finally { Pop-Location }

