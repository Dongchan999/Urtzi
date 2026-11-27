"""Measure the Windows reader's page-loading call. Run after build.ps1."""
import base64
import os
from pathlib import Path
import subprocess
import tempfile


def fixture(path, count):
    pages = [4 + i * 2 for i in range(count)]
    kids = " ".join(f"{p} 0 R" for p in pages)
    objects = ["<< /Type /Catalog /Pages 2 0 R >>",
               f"<< /Type /Pages /Count {count} /Kids [{kids}] >>",
               "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    for i, p in enumerate(pages):
        ops = [f"BT /F 18 Tf 45 780 Td (Report page {i + 1}) Tj ET"]
        for k in range(30):
            y = 740 - 20 * k
            ops.append(f"BT /F 11 Tf 45 {y} Td (Item {k + 1}) Tj ET")
            ops.append(f"q 0.15 0.4 0.55 rg 155 {y} {48 + (i+k) % 200} 10 re f Q")
        stream = "\n".join(ops)
        objects.extend([f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
                        f"/Resources << /Font << /F 3 0 R >> >> /Contents {p+1} 0 R >>",
                        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream"])
    data = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data.extend(f"{i} 0 obj\n{obj}\nendobj\n".encode("ascii"))
    xref = len(data)
    data.extend(f"xref\n0 {len(objects)+1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        data.extend(f"{offset:010d} 00000 n \n".encode())
    data.extend(f"trailer\n<< /Size {len(objects)+1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    path.write_bytes(data)


runner = r"""
$ErrorActionPreference='Stop'
$a=[Reflection.Assembly]::LoadFrom($env:URTZI_BENCH_EXE)
$read=$a.GetType('Urtzi.PdfSheet').GetMethod('Read')
$clock=[Diagnostics.Stopwatch]::new()
'case,page,ms'
foreach($n in 9,500) {
    $path=[IO.Path]::Combine($env:URTZI_BENCH_FOLDER,"$n.pdf")
    foreach($i in 0..20) {
        $p=if($i -lt 11){$i % $n}else{(($i-10)*127) % $n}
        $clock.Restart()
        $sheet=$read.Invoke($null,@($path,[int]$p,[Threading.CancellationToken]::None))
        $clock.Stop()
        if($sheet.Page -ne $p -or $sheet.Count -ne $n){throw 'Page mismatch'}
        $case=if($i -eq 0){"warmup$n"}else{"pdf$n"}
        "$case,$($p+1),$($clock.ElapsedMilliseconds)"
    }
}
foreach($i in 1..20) {
    $start=[Diagnostics.ProcessStartInfo]::new($env:URTZI_BENCH_EXE,'--hosted')
    $start.UseShellExecute=$false; $start.CreateNoWindow=$true; $start.RedirectStandardInput=$true
    $clock.Restart(); $p=[Diagnostics.Process]::Start($start)
    try {
        $p.StandardInput.Close(); $p.WaitForExit(); $clock.Stop()
        if($p.ExitCode -ne 3){throw 'Unexpected worker exit'}
        "startup,0,$($clock.ElapsedMilliseconds)"
    } finally {$p.Dispose()}
}
"""

if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory() as temp:
        for pages in (9, 500):
            fixture(Path(temp) / f"{pages}.pdf", pages)
        command = base64.b64encode(runner.encode("utf-16le")).decode()
        subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", command],
                       env={**os.environ, "URTZI_BENCH_EXE": str(root / "Urtzi.exe"),
                            "URTZI_BENCH_FOLDER": temp}, check=True)
