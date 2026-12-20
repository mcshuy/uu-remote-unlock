#!/usr/bin/env python3
"""Runtime entitlement override for UU Remote's controller (GameViewer.exe).

The Frida agent locates the video-rule functions by their stable log strings,
cross-references and PE exception data, so no version-specific offsets are
needed.  This launcher attaches to an already running controller and prints /
records entitlement decisions that were overridden.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys
import time

__version__ = "1.0.0"
HERE = Path(__file__).resolve().parent
AGENT = HERE / "agent" / "uu_unlock.js"
DEFAULT_LOG = HERE / "logs" / "uu_unlock.log"


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description="Hook UU Remote video entitlements in the running controller."
    )
    parser.add_argument("--pid", type=int, help="GameViewer.exe PID (default: auto-detect)")
    parser.add_argument("--log", type=Path, default=DEFAULT_LOG, help="event log path")
    parser.add_argument("--duration", type=float, default=0, help="detach after N seconds (0 = until Ctrl+C)")
    parser.add_argument("--quiet-heartbeat", action="store_true", help="write heartbeats to log without printing them")
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    return parser.parse_args(argv)


def find_controller_pid():
    import frida

    matches = []
    for proc in frida.get_local_device().enumerate_processes():
        if proc.name.lower() == "gameviewer.exe":
            matches.append(proc.pid)
    if not matches:
        return None
    return matches[0]


def main(argv=None) -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    args = parse_args(argv)
    try:
        import frida
    except ImportError:
        print("Missing dependency: pip install -r requirements.txt", file=sys.stderr)
        return 2
    if not AGENT.is_file():
        print(f"Agent file is missing: {AGENT}", file=sys.stderr)
        return 2

    pid = args.pid
    if pid is None:
        pid = find_controller_pid()
    if pid is None:
        print("GameViewer.exe is not running. Start UU Remote on the computer you operate, then rerun.", file=sys.stderr)
        return 2

    args.log.parent.mkdir(parents=True, exist_ok=True)
    logfile = args.log.open("a", encoding="utf-8", buffering=1)
    state = {"ready": None, "fatal": None, "detached": None, "last_stats": None}

    def record(payload):
        logfile.write(json.dumps(payload, ensure_ascii=False) + "\n")

    def on_message(message, data):
        if message.get("type") == "error":
            text = "JS-ERROR " + json.dumps(message, ensure_ascii=False)
            logfile.write(text + "\n")
            print(text, file=sys.stderr, flush=True)
            state["fatal"] = message.get("stack") or message.get("description") or text
            return
        if message.get("type") != "send":
            return
        payload = message.get("payload")
        record(payload)
        if not isinstance(payload, dict):
            return
        ev = payload.get("ev")
        if ev == "ready":
            state["ready"] = payload
            print(f"[ready] {payload.get('module')} pid={payload.get('pid')} base={payload.get('base')} agent={payload.get('agentVersion')}")
            print(f"[mode ] {payload.get('mode')}")
            for role, info in payload.get("resolved", {}).items():
                print(f"  {role:<15} RVA={info['rva']:<10} size={info['size']:<5} <- {info['anchor']}")
            for role, problem in payload.get("problems", {}).items():
                print(f"  [skip] {role}: {problem}")
            print("[hook ] active. Choose the paid frame-rate / quality / custom-bitrate options in a remote session.")
        elif ev == "unlock":
            print(f"[override] {json.dumps(payload, ensure_ascii=False)}", flush=True)
        elif ev == "error":
            print(f"[error] {json.dumps(payload, ensure_ascii=False)}", file=sys.stderr, flush=True)
        elif ev == "fatal":
            print(f"[fatal] {payload.get('error')}", file=sys.stderr, flush=True)
            state["fatal"] = payload.get("error")
        elif ev == "heartbeat":
            stats = payload.get("stats", {})
            if not args.quiet_heartbeat and stats != state["last_stats"]:
                print(f"[stats] {json.dumps(stats, ensure_ascii=False)} calls={json.dumps(payload.get('calls', {}))}", flush=True)
            state["last_stats"] = stats

    try:
        session = frida.get_local_device().attach(pid)
    except Exception as exc:
        print(f"Cannot attach to GameViewer.exe pid={pid}: {exc}", file=sys.stderr)
        logfile.close()
        return 1
    session.on("detached", lambda reason, crash=None: state.update(detached=reason or "detached"))

    script = None
    try:
        script = session.create_script(AGENT.read_text(encoding="utf-8"))
        script.on("message", on_message)
        logfile.write(f"\n### agent={__version__} pid={pid} at {time.strftime('%Y-%m-%d %H:%M:%S')}\n")
        script.load()
        deadline = time.time() + args.duration if args.duration > 0 else None
        while state["fatal"] is None and state["detached"] is None:
            if deadline is not None and time.time() >= deadline:
                break
            time.sleep(0.2)
    except KeyboardInterrupt:
        pass
    except Exception as exc:
        print(f"Frida session failed: {exc}", file=sys.stderr)
        state["fatal"] = state["fatal"] or str(exc)
    finally:
        if script is not None:
            try:
                script.unload()
            except Exception:
                pass
        try:
            session.detach()
        except Exception:
            pass
        code = 1 if state["fatal"] else 0
        if state["ready"] is None and state["fatal"]:
            print(f"[fatal] {state['fatal']}", file=sys.stderr)
        logfile.write("### detached\n")
        logfile.close()
    return code


if __name__ == "__main__":
    raise SystemExit(main())
