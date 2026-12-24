#!/usr/bin/env python3
"""Read the bundled libmpv-2.dll's import table and refuse a surprise.

The native player failed on the owner's machine with "libmpv-2.dll is there
but Windows would not load it", which is what a missing dependent DLL looks
like. The cause was one import: vulkan-1.dll, which a machine with a
Vulkan-capable driver has in System32 and a clean one does not.

So the set the installer ships is checked, not assumed. This reads the real
import table of the real file - no list maintained by hand - and fails when
anything outside Windows plus the one loader we ship appears. A future mpv
archive that starts importing something else stops the build here, with the
name, instead of failing on his PC.

Exit 0 when the imports are exactly what we expect and both shipped files are
present; exit 1 with the offenders otherwise.
"""

import os
import struct
import sys

# Every one of these ships with Windows 10 and 11. Anything not listed here is
# a dependency the installer has to carry.
WINDOWS = {
    "advapi32.dll", "avicap32.dll", "avrt.dll", "bcrypt.dll",
    "bcryptprimitives.dll", "crypt32.dll", "d2d1.dll", "dwmapi.dll",
    "dwrite.dll", "gdi32.dll", "imm32.dll", "iphlpapi.dll", "kernel32.dll",
    "normaliz.dll", "ntdll.dll", "ole32.dll", "oleaut32.dll", "opengl32.dll",
    "secur32.dll", "setupapi.dll", "shcore.dll", "shell32.dll", "shlwapi.dll",
    "user32.dll", "uxtheme.dll", "version.dll", "winmm.dll", "wldap32.dll",
    "ws2_32.dll",
    # The Universal CRT and the WinRT shims are part of Windows 10+.
    "api-ms-win-core-path-l1-1-0.dll",
    "api-ms-win-core-synch-l1-2-0.dll",
    "api-ms-win-core-winrt-error-l1-1-1.dll",
    "api-ms-win-core-winrt-l1-1-0.dll",
    "api-ms-win-crt-convert-l1-1-0.dll",
    "api-ms-win-crt-environment-l1-1-0.dll",
    "api-ms-win-crt-filesystem-l1-1-0.dll",
    "api-ms-win-crt-heap-l1-1-0.dll",
    "api-ms-win-crt-locale-l1-1-0.dll",
    "api-ms-win-crt-math-l1-1-0.dll",
    "api-ms-win-crt-multibyte-l1-1-0.dll",
    "api-ms-win-crt-private-l1-1-0.dll",
    "api-ms-win-crt-runtime-l1-1-0.dll",
    "api-ms-win-crt-stdio-l1-1-0.dll",
    "api-ms-win-crt-string-l1-1-0.dll",
    "api-ms-win-crt-time-l1-1-0.dll",
    "api-ms-win-crt-utility-l1-1-0.dll",
}

# The one dependency libmpv has that Windows does not always provide.
SHIPPED = {"vulkan-1.dll"}


def imports(path):
    data = open(path, "rb").read()
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe:pe + 4] != b"PE\0\0":
        raise SystemExit("%s is not a PE file" % path)
    sections = struct.unpack_from("<H", data, pe + 6)[0]
    opt = pe + 24
    magic = struct.unpack_from("<H", data, opt)[0]
    plus = magic == 0x20B
    dirs = opt + (112 if plus else 96)
    rva, size = struct.unpack_from("<II", data, dirs + 8)
    if not rva:
        raise SystemExit("%s has no import directory" % path)
    table = opt + struct.unpack_from("<H", data, pe + 20)[0]
    spans = []
    for i in range(sections):
        off = table + i * 40
        vsize, vaddr, rawsize, rawptr = struct.unpack_from("<IIII", data, off + 8)
        spans.append((vaddr, vsize, rawsize, rawptr))

    def to_offset(addr):
        for vaddr, vsize, rawsize, rawptr in spans:
            if vaddr <= addr < vaddr + max(vsize, rawsize):
                return rawptr + (addr - vaddr)
        raise SystemExit("rva %#x is outside every section" % addr)

    names = []
    at = to_offset(rva)
    while True:
        desc = data[at:at + 20]
        if len(desc) < 20:
            break
        original, _ts, _fc, name_rva, _first = struct.unpack_from("<IIIII", desc, 0)
        if name_rva == 0 and original == 0:
            break
        start = to_offset(name_rva)
        names.append(data[start:data.index(b"\0", start)].decode("ascii", "replace"))
        at += 20
    return names


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    resources = os.path.join(root, "src-tauri", "resources")
    dll = os.path.join(resources, "libmpv-2.dll")
    if not os.path.isfile(dll):
        raise SystemExit("the bundled libmpv-2.dll is missing: %s" % dll)

    found = sorted({name.lower() for name in imports(dll)})
    unknown = [n for n in found if n not in WINDOWS and n not in SHIPPED]
    missing_shipped = [n for n in SHIPPED if n not in found]

    print("libmpv-2.dll imports %d DLLs" % len(found))
    for name in found:
        tag = "windows" if name in WINDOWS else ("shipped" if name in SHIPPED else "UNKNOWN")
        print("  %-40s %s" % (name, tag))

    problems = []
    for name in unknown:
        problems.append("libmpv imports %s, which is neither part of Windows nor shipped: "
                        "add it to the bundle and to this allowlist" % name)
    for name in missing_shipped:
        problems.append("%s is in the shipped set but libmpv does not import it: "
                        "drop it from the bundle rather than carrying it" % name)
    for name in sorted(SHIPPED):
        path = os.path.join(resources, name)
        if not os.path.isfile(path):
            problems.append("%s is imported but not in the bundle: %s" % (name, path))

    if problems:
        for problem in problems:
            print("FAIL: " + problem)
        return 1
    print("OK: every import is Windows itself or the one loader the bundle carries")
    return 0


if __name__ == "__main__":
    sys.exit(main())
