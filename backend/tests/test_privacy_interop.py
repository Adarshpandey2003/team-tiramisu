"""Python-sealed ciphertext opens in libsodium-wrappers (the hospital browser) and vice versa."""
import shutil
import subprocess

import pytest

from app.settings import BACKEND_DIR

ROOT = BACKEND_DIR.parent
SCRIPT = ROOT / "scripts" / "js_seal_check.mjs"
HAS_NODE = shutil.which("node") is not None and (ROOT / "frontend" / "node_modules" / "libsodium-wrappers").exists()


@pytest.mark.skipif(not HAS_NODE, reason="node or frontend/node_modules/libsodium-wrappers not available")
def test_python_seal_opens_in_libsodium_js():
    result = subprocess.run(["node", str(SCRIPT)], cwd=ROOT, capture_output=True, text=True, timeout=120)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "ALL INTEROP CHECKS PASSED" in result.stdout
