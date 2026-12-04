"""Start backend (FastAPI/uvicorn) and frontend (Vite) together, with prefixed output. Ctrl+C stops both.

Run from anywhere (plain Python, no bash, works in PowerShell / cmd):
  python scripts/dev.py                                   backend :8000, frontend :5173
  python scripts/dev.py --mock                            offline LLM (LLM_PROVIDER=mock for the backend)
  python scripts/dev.py --backend-port 8121 --frontend-port 5191 --bypass-lock   second copy next to a running one

Vite proxies /api and /ws to the backend; the backend port is passed to it via TIB_BACKEND.
Only the standard library is used, so any Python 3.10+ can run this launcher (the backend itself uses
backend/.venv).
"""
from __future__ import annotations

import argparse
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
IS_WINDOWS = os.name == "nt"
VENV_PYTHON = BACKEND / ".venv" / ("Scripts/python.exe" if IS_WINDOWS else "bin/python")

SETUP_HINT = """\
Setup is incomplete. From the repo root (PowerShell):

  py -3.12 -m venv backend\\.venv
  backend\\.venv\\Scripts\\python -m pip install -r backend\\requirements.txt
  copy backend\\.env.example backend\\.env        # then edit LLM_* (or start with --mock)
  cd frontend; npm install; cd ..
  backend\\.venv\\Scripts\\python scripts\\gen_keys.py
  python scripts\\dev.py
"""

# ANSI colours; Windows 10+ terminals understand them once VT mode is on (os.system("") enables it).
COLORS = {"backend": "\033[36m", "frontend": "\033[35m", "dev": "\033[33m"}
RESET = "\033[0m"
_print_lock = threading.Lock()


def log(name: str, line: str, color: bool) -> None:
    prefix = f"[{name}]".ljust(11)
    if color:
        prefix = f"{COLORS.get(name, '')}{prefix}{RESET}"
    with _print_lock:
        try:
            sys.stdout.write(f"{prefix}{line}\n")
        except UnicodeEncodeError:
            enc = sys.stdout.encoding or "ascii"
            sys.stdout.write(f"{prefix}{line}\n".encode(enc, "replace").decode(enc))
        sys.stdout.flush()


def check_setup() -> list[str]:
    missing = []
    if not VENV_PYTHON.exists():
        missing.append(f"backend virtualenv ({VENV_PYTHON.relative_to(ROOT)})")
    if not (FRONTEND / "node_modules").is_dir():
        missing.append("frontend/node_modules (run npm install in frontend/)")
    if not (BACKEND / ".env").exists():
        # Not fatal: settings fall back to LLM_PROVIDER=mock defaults.
        log("dev", "note: backend/.env not found, the backend uses its built-in defaults (mock LLM)", False)
    return missing


def npm_command() -> str:
    if IS_WINDOWS:
        return shutil.which("npm.cmd") or "npm.cmd"
    return shutil.which("npm") or "npm"


def spawn(name: str, cmd: list[str], cwd: Path, env: dict[str, str]) -> subprocess.Popen:
    kwargs: dict = {}
    if IS_WINDOWS:
        # Own process group so Ctrl+C in this console is handled by us, and we can stop the whole tree.
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    return subprocess.Popen(
        cmd,
        cwd=cwd,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        **kwargs,
    )


def pump(name: str, proc: subprocess.Popen, color: bool) -> None:
    assert proc.stdout is not None
    for line in proc.stdout:
        log(name, line.rstrip("\r\n"), color)
    log(name, f"exited with code {proc.wait()}", color)


def stop(proc: subprocess.Popen) -> None:
    """Stop a child and everything it started (npm -> node vite, uvicorn --reload -> worker)."""
    if proc.poll() is not None:
        return
    if IS_WINDOWS:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
    else:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            return
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--backend-port", type=int, default=8000)
    parser.add_argument("--frontend-port", type=int, default=5173)
    parser.add_argument("--mock", action="store_true", help="run the backend with LLM_PROVIDER=mock (offline, no API key)")
    parser.add_argument("--no-reload", action="store_true", help="start uvicorn without --reload")
    parser.add_argument("--no-color", action="store_true", help="plain prefixes without ANSI colours")
    parser.add_argument("--bypass-lock", action="store_true",
                        help="let Vite start although another Vite dev server runs for this project (second copy on another port)")
    args = parser.parse_args()

    if not sys.stdout.isatty():
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # redirected to a file: keep Vite's symbols intact
    color = not args.no_color and sys.stdout.isatty()
    if color and IS_WINDOWS:
        os.system("")  # enables ANSI escape processing in the Windows console

    missing = check_setup()
    if missing:
        for m in missing:
            log("dev", f"missing: {m}", color)
        print()
        print(SETUP_HINT)
        return 1

    backend_url = f"http://localhost:{args.backend_port}"
    frontend_url = f"http://localhost:{args.frontend_port}"

    backend_env = os.environ.copy()
    backend_env["PYTHONUNBUFFERED"] = "1"
    backend_env["PYTHONIOENCODING"] = "utf-8"
    if args.mock:
        backend_env["LLM_PROVIDER"] = "mock"  # environment variables win over backend/.env

    frontend_env = os.environ.copy()
    frontend_env["TIB_BACKEND"] = backend_url
    frontend_env.setdefault("FORCE_COLOR", "1" if color else "0")

    backend_cmd = [str(VENV_PYTHON), "-m", "uvicorn", "app.main:app", "--port", str(args.backend_port)]
    if not args.no_reload:
        backend_cmd += ["--reload", "--reload-dir", "app"]  # never watch .venv (pip installs would restart it endlessly)
    # `npm run dev -- --port N --strictPort`: fail loudly instead of silently moving to another port.
    frontend_cmd = [npm_command(), "run", "dev", "--", "--port", str(args.frontend_port), "--strictPort"]
    if args.bypass_lock:
        frontend_cmd.append("--bypass-lock")

    log("dev", f"backend  {backend_url}  (LLM_PROVIDER={'mock' if args.mock else 'from backend/.env'})", color)
    log("dev", f"frontend {frontend_url}  (proxy /api, /ws -> {backend_url})", color)
    log("dev", "Ctrl+C stops both", color)

    procs: dict[str, subprocess.Popen] = {}
    try:
        procs["backend"] = spawn("backend", backend_cmd, BACKEND, backend_env)
        procs["frontend"] = spawn("frontend", frontend_cmd, FRONTEND, frontend_env)
    except OSError as exc:
        log("dev", f"could not start: {exc}", color)
        for p in procs.values():
            stop(p)
        return 1

    threads = [threading.Thread(target=pump, args=(n, p, color), daemon=True) for n, p in procs.items()]
    for t in threads:
        t.start()

    code = 0
    try:
        # Stop everything as soon as one side dies (e.g. port already in use).
        while all(p.poll() is None for p in procs.values()):
            time.sleep(0.3)
        dead = next(n for n, p in procs.items() if p.poll() is not None)
        code = procs[dead].returncode or 1
        log("dev", f"{dead} stopped, shutting down the other one", color)
    except KeyboardInterrupt:
        log("dev", "Ctrl+C: stopping backend and frontend", color)
    finally:
        for p in procs.values():
            stop(p)
        for t in threads:
            t.join(timeout=3)
    return code


if __name__ == "__main__":
    sys.exit(main())
