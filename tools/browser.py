"""Headless Edge driver, standard library only.

python tools/browser.py URL [--size 1440x900] [--mobile] [--wait 2] [--eval JS ...] [--shot out.png] [--timeout 120]
Steps --eval (async function body; use `return`) and --shot run in the order given.
Prints console output, page errors and eval results. Exits 1 if the page raised an error.
"""
import base64, json, os, re, shutil, socket, struct, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

EDGE = [r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe"]


class CDP:
    def __init__(self, url, timeout):
        host, port, path = re.match(r"ws://([^:/]+):(\d+)(/.*)", url).groups()
        self.s = socket.create_connection((host, int(port)), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall((f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        self.f = self.s.makefile("rb")
        while self.f.readline().strip():
            pass
        self.n, self.failed = 0, False

    def send(self, data):
        n, mask = len(data), os.urandom(4)
        head = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else
               bytes([0xFE]) + struct.pack(">H", n) if n < 65536 else bytes([0xFF]) + struct.pack(">Q", n))
        self.s.sendall(head + mask + bytes(b ^ mask[i & 3] for i, b in enumerate(data)))

    def recv(self):
        out = b""
        while True:
            a, b = self.f.read(2)
            n = b & 127
            if n == 126: n = struct.unpack(">H", self.f.read(2))[0]
            elif n == 127: n = struct.unpack(">Q", self.f.read(8))[0]
            data = self.f.read(n)
            if a & 15 in (0, 1):
                out += data
                if a & 128: return json.loads(out)

    def event(self, m):
        p = m.get("params", {})
        if m.get("method") == "Runtime.consoleAPICalled":
            print(f"[{p['type']}]", *[a.get("value", a.get("description", "")) for a in p["args"]], flush=True)
        elif m.get("method") == "Runtime.exceptionThrown":
            d = p["exceptionDetails"]
            self.failed = True
            print("[PAGE ERROR]", d.get("exception", {}).get("description", d["text"]), d.get("url", ""), flush=True)
        elif m.get("method") == "Log.entryAdded" and p["entry"]["level"] == "error" and "favicon" not in p["entry"].get("url", ""):
            self.failed = True
            print("[LOG ERROR]", p["entry"]["text"], p["entry"].get("url", ""), flush=True)

    def call(self, method, **params):
        self.n += 1
        self.send(json.dumps({"id": self.n, "method": method, "params": params}).encode())
        while True:
            m = self.recv()
            if m.get("id") == self.n:
                if "error" in m: raise RuntimeError(m["error"])
                return m["result"]
            self.event(m)

    def eval(self, js):
        r = self.call("Runtime.evaluate", expression=f"(async()=>{{{js}\n}})()", awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in r:
            self.failed = True
            return "EVAL ERROR " + r["exceptionDetails"].get("exception", {}).get("description", "")
        return r["result"].get("value")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    args = sys.argv[1:]
    url, size, mobile, wait, timeout, steps = args.pop(0), "1440x900", False, 2.0, 120.0, []
    while args:
        a = args.pop(0)
        if a == "--mobile": mobile = True
        elif a == "--size": size = args.pop(0)
        elif a == "--wait": wait = float(args.pop(0))
        elif a == "--timeout": timeout = float(args.pop(0))
        elif a in ("--eval", "--shot"): steps.append((a, args.pop(0)))
        else: sys.exit(f"Unknown option {a}")
    w, h = map(int, size.split("x"))
    profile = tempfile.mkdtemp(prefix="terrarium-")
    exe = next(p for p in EDGE if os.path.exists(p))
    proc = subprocess.Popen([exe, "--headless=new", "--remote-debugging-port=0", f"--user-data-dir={profile}",
                             "--no-first-run", "--disable-extensions", "--disable-sync", "about:blank"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    cdp = None
    try:
        pf = Path(profile, "DevToolsActivePort")
        for _ in range(150):
            try: port = pf.read_text().split()[0]; break
            except (OSError, IndexError): time.sleep(.1)  # not there yet, or still being written
        else: sys.exit("The browser did not start.")
        for _ in range(50):
            pages = [t for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json")) if t["type"] == "page"]
            if pages: break
            time.sleep(.1)
        cdp = CDP(pages[0]["webSocketDebuggerUrl"], timeout)
        for d in ("Runtime", "Log", "Page"): cdp.call(d + ".enable")
        cdp.call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=mobile)
        if mobile: cdp.call("Emulation.setTouchEmulationEnabled", enabled=True)
        cdp.call("Page.navigate", url=url)
        cdp.eval(f"await new Promise(r=>setTimeout(r,{wait * 1000}))")
        for kind, value in steps:
            if kind == "--eval": print("=>", json.dumps(cdp.eval(value), ensure_ascii=False), flush=True)
            else:
                Path(value).write_bytes(base64.b64decode(cdp.call("Page.captureScreenshot", format="png")["data"]))
                print("saved", value)
        cdp.eval("return 1")  # drain pending events
        failed = cdp.failed
        try: cdp.call("Browser.close")
        except Exception: pass
    finally:
        try: proc.wait(5)
        except subprocess.TimeoutExpired: proc.kill()
        time.sleep(.3)
        shutil.rmtree(profile, ignore_errors=True)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
