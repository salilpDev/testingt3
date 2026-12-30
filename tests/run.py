"""Runs every test in a headless browser: uv run tests/run.py [text]

With text, only tests whose name contains it run. Exits 1 if anything fails. Standard library only.
"""
import json
import subprocess
import sys
import threading
from functools import partial
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
from serve import Handler, Server  # noqa: E402

LIMIT = 150  # seconds
SCRIPT = f"""
const end = Date.now() + {LIMIT - 20} * 1000;
while (!window.testResults?.done && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
return window.testResults ?? null;
"""


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    server = Server(("127.0.0.1", 0), partial(Handler, directory=str(ROOT)))  # port 0: any free port
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    only = f"?only={quote(sys.argv[1])}" if len(sys.argv) > 1 else ""
    url = f"http://127.0.0.1:{server.server_address[1]}/tests/index.html{only}"
    browser = subprocess.Popen([sys.executable, str(ROOT / "tools" / "browser.py"), url, "--size", "1440x1000", "--wait", "0.5",
                                "--timeout", str(LIMIT), "--eval", SCRIPT],
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8")
    try:
        output, _ = browser.communicate(timeout=LIMIT + 20)
    except (subprocess.TimeoutExpired, KeyboardInterrupt) as error:
        if sys.platform == "win32":  # the browser is a child of browser.py, so end the whole tree
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(browser.pid)], capture_output=True)
        browser.kill()
        print("Interrupted." if isinstance(error, KeyboardInterrupt) else "FAILED: the browser did not finish in time.")
        return 1
    finally:
        server.shutdown()
        server.server_close()

    lines = output.splitlines()
    answer = next((line[3:] for line in reversed(lines) if line.startswith("=> ")), None)
    try:
        results = json.loads(answer)
    except (TypeError, ValueError):
        results = None
    if not isinstance(results, dict):
        print(output, "FAILED: the test page gave no results.", sep="\n")
        return 1
    for failure in results["failures"]:
        print(f"FAIL {failure['test']}\n     {failure['message']}")
    errors = [line for line in lines if line.startswith(("[PAGE ERROR]", "[LOG ERROR]"))]
    for line in errors:
        print(line)
    if not results["done"]:
        print("FAILED: the tests did not finish in time.")
    good = results["done"] and not results["failed"] and not errors and browser.returncode == 0
    print(f"{'Passed' if good else 'FAILED'}: {results['passed']} passed, {results['failed']} failed, {len(errors)} page errors, {results['seconds']} s.")
    return 0 if good else 1


if __name__ == "__main__":
    sys.exit(main())
