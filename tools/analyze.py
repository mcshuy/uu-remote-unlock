#!/usr/bin/env python3
"""Offline mirror of the runtime resolver.

Usage:
    python tools/analyze.py path\\to\\GameViewer.exe

Requires the optional development dependency `pefile`.  This is the tool to
run against a freshly downloaded GameViewer.exe to check, without injecting
anything, whether the current agent would resolve every role.
"""
from __future__ import annotations

import argparse
import bisect
import json
from pathlib import Path
import struct

import pefile

ANCHORS = {
    "frame_rate": ["screen_refresh_rate_entitlement result=\0"],
    "video_quality": ["screen_quality_entitlement result=\0"],
    "custom_bitrate": ["screen_custom_bitrate_entitlement result=\0"],
    "bitrate_limit": [
        "screen_custom_bitrate_limit result=limited effective_limit_mbps=",
        "screen_custom_bitrate_limit result=fallback reason=invalid_service_limit",
        "screen_custom_bitrate_limit result=service_limit reason=unlimited_entitlement",
    ],
    "upsell_guide": [
        "screen_custom_bitrate_guide result=hidden membership_grant=",
        "screen_custom_bitrate_guide result=visible badge=",
    ],
}


def analyze(path: Path):
    pe = pefile.PE(str(path), fast_load=True)
    base = pe.OPTIONAL_HEADER.ImageBase
    raw = path.read_bytes()
    sections = []
    for s in pe.sections:
        sections.append({
            "name": s.Name.rstrip(b"\0").decode("latin1"),
            "rva": s.VirtualAddress,
            "vsize": s.Misc_VirtualSize,
            "raw_off": s.PointerToRawData,
            "raw_size": s.SizeOfRawData,
            "chars": s.Characteristics,
            "data": raw[s.PointerToRawData:s.PointerToRawData + s.SizeOfRawData],
        })
    exc = pe.OPTIONAL_HEADER.DATA_DIRECTORY[3]
    pd = next(s for s in sections if s["rva"] <= exc.VirtualAddress < s["rva"] + max(s["vsize"], s["raw_size"]))
    pd_off = exc.VirtualAddress - pd["rva"]
    funcs = []
    for i in range(exc.Size // 12):
        begin, end, _ = struct.unpack_from("<III", pd["data"], pd_off + i * 12)
        if begin and end > begin:
            funcs.append((begin, end))
    funcs.sort()
    starts = [f[0] for f in funcs]

    wanted = {}
    for role, strings in ANCHORS.items():
        for text in strings:
            needle = text.encode("ascii")
            for s in sections:
                if s["chars"] & 0x20000000:
                    continue
                pos = 0
                while True:
                    at = s["data"].find(needle, pos)
                    if at < 0:
                        break
                    wanted[s["rva"] + at] = (role, text.replace("\0", "\\0"))
                    pos = at + 1

    hits = {}
    for s in sections:
        if not (s["chars"] & 0x20000000):
            continue
        buf = s["data"]
        for i in range(len(buf) - 7):
            if (buf[i] & 0xF8) != 0x48 or buf[i + 1] != 0x8D or (buf[i + 2] & 0xC7) != 0x05:
                continue
            disp = struct.unpack_from("<i", buf, i + 3)[0]
            target = s["rva"] + i + 7 + disp
            if target not in wanted:
                continue
            role, anchor = wanted[target]
            j = bisect.bisect_right(starts, s["rva"] + i) - 1
            if j < 0:
                continue
            begin, end = funcs[j]
            if not (begin <= s["rva"] + i < end):
                continue
            size = end - begin
            if size < 0x80 or size > 0x4000:
                continue
            hits.setdefault(role, {})
            hits[role].setdefault(begin, {"rva": begin, "size": size, "anchor": anchor})
    return base, pe.OPTIONAL_HEADER.SizeOfImage, funcs, hits


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("binary", type=Path)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    base, image_size, funcs, hits = analyze(args.binary)
    report = {
        "binary": str(args.binary),
        "base": hex(base),
        "image_size": hex(image_size),
        "functions": len(funcs),
        "resolved": {},
        "problems": {},
    }
    for role in ANCHORS:
        found = list(hits.get(role, {}).values())
        if len(found) == 1:
            report["resolved"][role] = {
                "rva": hex(found[0]["rva"]),
                "size": found[0]["size"],
                "anchor": found[0]["anchor"],
            }
        else:
            report["problems"][role] = "not found" if not found else "ambiguous: " + ", ".join(hex(x["rva"]) for x in found)
    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print(f"{args.binary} image={hex(image_size)} functions={len(funcs)}")
        for role, info in report["resolved"].items():
            print(f"  {role:<15} RVA={info['rva']:<10} size={info['size']:<5} <- {info['anchor']}")
        for role, problem in report["problems"].items():
            print(f"  [missing] {role}: {problem}")
    return 1 if report["problems"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
