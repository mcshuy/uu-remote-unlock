#!/usr/bin/env python3
"""Attach the UU Remote Android entitlement agent through Frida."""
from __future__ import annotations

import argparse
import json
import sys
import threading
import time
from pathlib import Path

__version__ = "1.3.1"
APP = "com.netease.uuremote"
HERE = Path(__file__).resolve().parent
DEFAULT_JS = HERE / "uu_unlock.js"


def open_device(spec: str, timeout_ms: int):
    import frida

    errors = []
    choices = ["usb", "127.0.0.1:27042"] if spec == "auto" else [spec]
    for choice in choices:
        try:
            if choice == "usb":
                return frida.get_usb_device(timeout=timeout_ms)
            if choice == "local":
                return frida.get_local_device()
            return frida.get_device_manager().add_remote_device(choice)
        except Exception as exc:
            errors.append(f"{choice}: {exc}")
    raise RuntimeError("no Frida endpoint (" + "; ".join(errors) + ")")


def find_app_pid(device, wanted: int | None) -> int:
    if wanted is not None:
        return wanted
    # Android's application list reports the main package PID. The raw process
    # list can expose only the :watchdog helper on some Frida/Android builds.
    applications = [a for a in device.enumerate_applications()
                    if a.identifier == APP and a.pid > 0]
    if applications:
        return applications[0].pid
    processes = device.enumerate_processes()
    matches = [p for p in processes if p.name == APP or
               ("uuremote" in p.name.lower() and ":" not in p.name)]
    if not matches:
        raise RuntimeError(f"{APP} is not running")
    return matches[0].pid


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="auto",
                        help="auto | usb | local | HOST:PORT (default: auto, then 127.0.0.1:27042)")
    parser.add_argument("--pid", type=int, help="existing app PID; otherwise discover it")
    parser.add_argument("--spawn", action="store_true", help="launch the app, wait for initialization, then attach")
    parser.add_argument("--js", type=Path, default=DEFAULT_JS, help="compiled Frida agent")
    parser.add_argument("--log", type=Path, default=Path("uu_unlock_android.jsonl"), help="JSONL evidence log")
    parser.add_argument("--duration", type=float, default=0, help="seconds; 0 = until Ctrl+C or app exit")
    parser.add_argument("--timeout-ms", type=int, default=2500, help="device discovery timeout")
    parser.add_argument("--verbose", action="store_true", help="also print raw inventory records")
    parser.add_argument("--version", action="version", version=__version__)
    args = parser.parse_args()

    try:
        device = open_device(args.host, args.timeout_ms)
        if args.spawn:
            pid = device.spawn([APP])
            device.resume(pid)
            # Java/Koin singletons do not exist at the earliest spawn point.
            # Let the application initialize, then attach to its main process.
            time.sleep(2.5)
        else:
            pid = find_app_pid(device, args.pid)
        session = device.attach(pid)
    except Exception as exc:
        print(f"[error] {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2

    args.log.parent.mkdir(parents=True, exist_ok=True)
    log = args.log.open("a", encoding="utf-8")
    done = threading.Event()
    state = {"ready": False, "fatal": False}

    def emit(kind: str, payload) -> None:
        row = {"t": time.strftime("%Y-%m-%dT%H:%M:%S"), "pid": pid, "kind": kind, "payload": payload}
        log.write(json.dumps(row, ensure_ascii=False, default=str) + "\n")
        log.flush()

    def describe(d: dict) -> None:
        kind = d.get("type")
        if kind == "inventory":
            print(f"[inventory] {len(d.get('features', []))} feature records; first={d.get('templates', [{}])[0].get('value')}")
            if args.verbose:
                print(json.dumps(d, ensure_ascii=False))
        elif kind == "ready":
            state["ready"] = True
            print(f"[ready] pid={pid}; agent={d.get('version')}; features={len(d.get('features', []))}")
        elif kind == "selftest":
            print(f"[selftest] canonical manager MEMBERSHIP records: {d.get('pass')}/{d.get('total')}")
            if args.verbose or d.get("pass") != d.get("total"):
                print(json.dumps(d, ensure_ascii=False))
        elif kind == "heartbeat":
            print(f"[heartbeat] {time.strftime('%H:%M:%S')} calls={json.dumps(d.get('calls'), ensure_ascii=False)}")
        elif kind == "fatal":
            state["fatal"] = True
            print(f"[fatal] {d.get('error')}", file=sys.stderr)
        else:
            print(f"[{kind}] {json.dumps(d, ensure_ascii=False)}")

    def on_message(message, data) -> None:
        emit("message", message)
        if message.get("type") == "send":
            describe(message.get("payload") or {})
        elif message.get("type") == "error":
            state["fatal"] = True
            print(f"[agent error] {message.get('description')}", file=sys.stderr)

    def on_detached(reason, crash) -> None:
        emit("detached", {"reason": reason, "crash": crash})
        print(f"[detached] reason={reason} crash={crash}")
        done.set()

    session.on("detached", on_detached)
    script = session.create_script(args.js.read_text(encoding="utf-8"), name="uu-unlock-android")
    script.on("message", on_message)
    try:
        script.load()
        emit("loaded", {"frida": __import__("frida").__version__, "agent": __version__})
        started = time.monotonic()
        while not done.wait(0.2):
            if state["fatal"]:
                break
            if args.duration > 0 and time.monotonic() - started >= args.duration:
                break
    except KeyboardInterrupt:
        print("[stop] Ctrl+C")
    except Exception as exc:
        print(f"[error] {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2
    finally:
        try:
            session.detach()
        except Exception:
            pass
        log.close()
    return 3 if state["fatal"] or not state["ready"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
