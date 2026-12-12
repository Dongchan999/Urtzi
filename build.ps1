$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
if (!(Test-Path (Join-Path $framework 'csc.exe'))) {
    $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
}
Push-Location $PSScriptRoot
try {
    # The AI connection is Urtzi.exe --mcp (src/McpHost.cs on Windows' Chakra): no Node.js build step.
    $refs = @('PresentationCore','PresentationFramework','WindowsBase','UIAutomationTypes','UIAutomationProvider') | ForEach-Object {
        '/reference:' + (Join-Path $framework "WPF\$_.dll")
    }
    $files = Get-ChildItem -LiteralPath src -Filter '*.cs' | ForEach-Object FullName
    $refs += @('Windows.Foundation','Windows.Storage','Windows.Graphics','Windows.Data','Windows.UI') | ForEach-Object {
        '/reference:' + (Join-Path $env:WINDIR "System32\WinMetadata\$_.winmd")
    }
    $refs += @('/reference:System.Runtime.dll','/reference:System.Runtime.WindowsRuntime.dll','/reference:System.Runtime.InteropServices.WindowsRuntime.dll')
    & (Join-Path $framework 'csc.exe') /nologo /target:winexe /platform:anycpu /optimize+ /codepage:65001 /out:Urtzi.exe /win32icon:assets\urtzi.ico /reference:System.Windows.Forms.DataVisualization.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Xml.Linq.dll /reference:System.Xaml.dll /reference:System.Web.Extensions.dll /reference:System.Net.Http.dll /reference:System.Security.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll @refs /resource:engine\urtzi-engine.js,urtzi-engine.js /resource:engine\urtzi-chart.js,urtzi-chart.js /resource:engine\word-pages.js,word-pages.js /resource:engine\start-page.js,start-page.js /resource:engine\urtzi-edit.js,urtzi-edit.js /resource:engine\native-edit.js,native-edit.js /resource:engine\native-document.js,native-document.js /resource:engine\memory-board.js,memory-board.js /resource:engine\settings-page.js,settings-page.js /resource:engine\web-page.js,web-page.js /resource:engine\reader-worker.js,reader-worker.js /resource:engine\sheet-reader.js,sheet-reader.js /resource:engine\planner.js,planner.js /resource:engine\font-metrics.js,font-metrics.js /resource:engine\file-kind.js,file-kind.js /resource:engine\hwpx-reader.js,hwpx-reader.js /resource:engine\kin-preprocess.js,kin-preprocess.js /resource:engine\side-panes.js,side-panes.js /resource:engine\doc-map.js,doc-map.js /resource:engine\inspect.js,inspect.js /resource:engine\evidence-check.js,evidence-check.js /resource:engine\text-address.js,text-address.js /resource:examples\first-light.html,first-light.html /resource:assets\urtzi.ico,urtzi.ico /resource:assets\mascot-head-64.png,mascot-head-64.png /resource:assets\mascot.png,mascot.png @files
    if ($LASTEXITCODE -ne 0) { throw 'Compile failed' }
} finally { Pop-Location }

