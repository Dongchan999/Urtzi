"""Windows, Python 3. Run only with local Node.js, Firefox and Windows JSRT."""
import ctypes
import hashlib
import os
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
core = root / "engine" / "urtzi-engine.js"
fixture = root / "tests" / "geometry.js"
extended = "--equilibrium" in sys.argv
kin = root / "engine" / "kin-preprocess.js"
if extended:
    fixture = root / "tests" / "equilibrium.js"
invoke = "equilibriumFixture(UrtziEngine,UrtziKin)" if extended else "geometryFixture(UrtziEngine)"

def jsrt():
    dll = ctypes.WinDLL(str(Path(os.environ["SystemRoot"]) / "System32" / "Chakra.dll"))
    ptr = ctypes.c_void_p
    runtime, context, result = ptr(), ptr(), ptr()
    def check(code):
        if code:
            raise RuntimeError("JSRT returned 0x%x" % code)
    check(dll.JsCreateRuntime(0, None, ctypes.byref(runtime)))
    try:
        check(dll.JsCreateContext(runtime, ctypes.byref(context)))
        check(dll.JsSetCurrentContext(context))
        script = ctypes.c_wchar_p("var performance={now:Date.now};\n" + core.read_text(encoding="utf8") +
                                  "\n" + (kin.read_text(encoding="utf8") if extended else "") +
                                  "\n" + fixture.read_text(encoding="utf8") + "\n" + invoke)
        check(dll.JsRunScript(script,1,ctypes.c_wchar_p("geometry.js"),ctypes.byref(result)))
        data, size = ptr(), ctypes.c_size_t()
        check(dll.JsStringToPointer(result, ctypes.byref(data), ctypes.byref(size)))
        return ctypes.wstring_at(data, size.value).encode("ascii")
    finally:
        dll.JsSetCurrentContext(None)
        dll.JsDisposeRuntime(runtime)

node_script = ("const UrtziEngine=require(process.argv[1]);const UrtziKin=require(process.argv[2]);" +
               fixture.read_text(encoding="utf8") + ";process.stdout.write(" + invoke + ");")
firefox = os.environ.get("FIREFOX_EXE", str(Path(os.environ["ProgramFiles"]) / "Mozilla Firefox" / "firefox.exe"))
results = {
    "V8": subprocess.check_output(["node", "-e", node_script, str(core), str(kin)]),
    "Chakra": jsrt(),
    "SpiderMonkey": subprocess.check_output([firefox, "-xpcshell", "-f", core.relative_to(root).as_posix(),
                                              "-f", kin.relative_to(root).as_posix(), "-f", fixture.relative_to(root).as_posix(),
                                              "-e", "print(" + invoke + ")"],cwd=root).replace(b"\r\n", b"\n").rstrip(b"\n"),
}
if os.environ.get("URTZI_QUICKJS_DLL"):
    ptr, size = ctypes.c_void_p, ctypes.c_size_t
    dll = ctypes.CDLL(os.environ["URTZI_QUICKJS_DLL"])
    dll.uq_create.argtypes = [ptr] * 4
    dll.uq_create.restype = ptr
    dll.uq_destroy.argtypes = [ptr]
    dll.uq_free_text.argtypes = [ptr, ptr]
    dll.uq_eval.argtypes = [ptr, ctypes.c_char_p, size, ctypes.c_char_p, ctypes.POINTER(ptr), ctypes.POINTER(size)]
    dll.uq_call.argtypes = [ptr, ctypes.c_char_p, ptr, size, ptr, ctypes.c_int, ctypes.POINTER(ptr), ctypes.POINTER(size)]
    # These fixtures supply their own JS measurer and never call native text functions.
    host = dll.uq_create(None, None, None, None)
    if not host:
        raise RuntimeError("QuickJS initialization failed")
    out, length = ptr(), size()
    try:
        wrapper = "var nativeDocument={fixture:function(){return " + invoke + ";}};"
        for name, data in [(p.name, p.read_bytes()) for p in (core, kin, fixture)] + [("run.js", wrapper.encode())]:
            if dll.uq_eval(host, data, len(data), name.encode(), ctypes.byref(out), ctypes.byref(length)):
                raise RuntimeError(ctypes.string_at(out, length.value))
        if dll.uq_call(host, b"fixture", None, 0, None, 0, ctypes.byref(out), ctypes.byref(length)):
            raise RuntimeError(ctypes.string_at(out, length.value))
        results["QuickJS"] = ctypes.string_at(out, length.value)
    finally:
        if out.value:
            dll.uq_free_text(host, out)
        dll.uq_destroy(host)
for name, result in results.items():
    print(name, len(result), hashlib.sha256(result).hexdigest())
if len(set(results.values())) != 1:
    raise SystemExit("Geometry differs between runtimes")
expected = ("5a51b8d4a171882538b3dea46307c108183ce5bf60394392b5692503cfd79591" if extended else
            "71f55897158390002f74c1eb0dcfbe38590f7c234c5c00a9418151aa83a72404")
if hashlib.sha256(results["V8"]).hexdigest() != expected:
    raise SystemExit("Geometry differs from the reviewed fixture")

