"""Windows regression test for concurrent Chrome captures and Unicode filenames."""
import json
import os
import struct
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

EXE = Path(__file__).resolve().parents[1] / "Urtzi.exe"
ORIGIN = "chrome-extension://idimgjicimebjkhegfjkoehindmbcomm/"


def check_capture(folder, start, number):
    marker = f"<p>page {number}</p>"
    page = {
        "type": "page", "open": False, "title": "a" * 59 + "\U0001f600",
        "url": "https://example.com/", "html": marker + "abc " * 120000,
    }
    data = json.dumps(page).encode("utf-8")
    start.wait(timeout=15)
    result = subprocess.run(
        [str(EXE), ORIGIN], input=struct.pack("<I", len(data)) + data,
        capture_output=True, timeout=30, check=True,
        env={**os.environ, "URTZI_WEB_FOLDER": str(folder)},
    )
    size = struct.unpack("<I", result.stdout[:4])[0]
    assert len(result.stdout) == size + 4
    reply = json.loads(result.stdout[4:])
    assert reply["ok"], reply
    return Path(reply["file"]), marker


if __name__ == "__main__":
    count = 12
    with tempfile.TemporaryDirectory() as temp, ThreadPoolExecutor(count) as pool:
        folder = Path(temp)
        start = Barrier(count)
        futures = [pool.submit(check_capture, folder, start, i) for i in range(count)]
        pages = [future.result() for future in futures]
        assert len({path for path, _ in pages}) == count
        for path, marker in pages:
            assert path.parent == folder and marker in path.read_text("utf-8")
        assert len(list(folder.iterdir())) == count
    print("PASS: 12 distinct captures, complete contents and usable Unicode filenames")
