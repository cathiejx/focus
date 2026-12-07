#!/usr/bin/env python3
"""focus! control panel.

A tiny web server that only this Mac can reach (http://localhost:47600).
It shows the control panel page and saves what you choose there to
config.json, which focus.js reads every second.

Uses only what comes with Python; nothing to install.
"""
import json
import os
import plistlib
import re
import secrets
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("FOCUS_DIR", HERE)
PORT = int(os.environ.get("FOCUS_PORT", "47600"))
CONFIG = os.path.join(DATA, "config.json")
BACKUP = os.path.join(DATA, "config.backup.json")
STATUS = os.path.join(DATA, "status.json")
PAGE = os.path.join(HERE, "panel.html")

# Changes are only accepted from the panel page itself: the page is given this
# code when it loads, and has to send it back with every change.
TOKEN = secrets.token_hex(16)
ALLOWED_HOSTS = {"localhost:%d" % PORT, "127.0.0.1:%d" % PORT}
LOCK = threading.Lock()

MAX_BODY = 300 * 1000
MAX_MINUTES = 24 * 60


# ---------------------------------------------------------------- tidying what the page sends

def clean_text(value, limit):
    if not isinstance(value, str):
        return ""
    return re.sub(r"[\x00-\x1f\x7f]", " ", value).strip()[:limit]


def clean_site(value):
    """'https://WWW.Example.com/Path?q' -> 'www.example.com/path'. '' if it isn't a site."""
    s = clean_text(value, 300).lower()
    s = re.sub(r"^[a-z]+://", "", s)
    s = re.sub(r"[?#].*$", "", s)
    host, slash, path = s.partition("/")
    host = re.sub(r"^[^@]*@", "", host)
    host = re.sub(r":\d+$", "", host).rstrip(".")
    path = (slash + path).rstrip("/")
    if not host or "." not in host or re.search(r"[^a-z0-9.\-_]", host):
        return ""
    if host in ("localhost", "127.0.0.1"):
        return ""
    if re.search(r"[^a-z0-9.\-_~%/@+=,;:!$&'()*]", path):
        return ""
    return host + path


def clean_sites(values, limit=60):
    out = []
    for v in values if isinstance(values, list) else []:
        s = clean_site(v)
        if s and s not in out:
            out.append(s)
        if len(out) >= limit:
            break
    return out


def clean_minutes(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0
    if value != value or value <= 0:  # NaN or not positive
        return 0
    return round(min(float(value), MAX_MINUTES), 2)


def clean_time(value):
    """A time in milliseconds since 1970, or 0."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0
    if value != value or value < 1e12 or value > 1e14:
        return 0
    return int(value)


def clean_id(value):
    s = re.sub(r"[^A-Za-z0-9_\-]", "", value if isinstance(value, str) else "")[:40]
    return s


def clean_pass(p):
    if not isinstance(p, dict):
        return None
    until = clean_time(p.get("until"))
    if not until or until <= time.time() * 1000:
        return None  # ended: drop it
    pid = clean_id(p.get("id")) or "p" + secrets.token_hex(4)
    if p.get("kind") == "open":
        return {"id": pid, "kind": "open", "until": until}
    if p.get("kind") == "budget":
        minutes = clean_minutes(p.get("minutes"))
        if minutes:
            return {"id": pid, "kind": "budget", "until": until, "minutes": minutes}
    return None


def clean_config(raw):
    if not isinstance(raw, dict) or not isinstance(raw.get("rules"), list):
        raise ValueError("not a settings object")
    now = time.time() * 1000
    rules, seen = [], set()
    for r in raw["rules"][:300]:
        if not isinstance(r, dict):
            continue
        rid = clean_id(r.get("id"))
        while not rid or rid in seen:
            rid = "r" + secrets.token_hex(4)
        kind = "app" if r.get("kind") == "app" else "site"
        mode = r.get("mode") if r.get("mode") in ("block", "limit", "off") else "block"
        rule = {"id": rid, "name": clean_text(r.get("name"), 60), "kind": kind, "mode": mode}
        if kind == "site":
            rule["sites"] = clean_sites(r.get("sites"))
            if not rule["sites"]:
                continue
            if r.get("sittingPer") == "site" and len(rule["sites"]) > 1:
                rule["sittingPer"] = "site"
        else:
            rule["bundleId"] = clean_text(r.get("bundleId"), 200)
            rule["process"] = clean_text(r.get("process"), 200)
            path = clean_text(r.get("appPath"), 500)
            if path:
                rule["appPath"] = path
            if not rule["bundleId"] or not (rule["process"] or path):
                continue
        if not rule["name"]:
            rule["name"] = rule["sites"][0] if kind == "site" else (rule["process"] or rule["bundleId"])
        if mode == "limit":
            rule["perSessionMinutes"] = clean_minutes(r.get("perSessionMinutes"))
            rule["perDayMinutes"] = clean_minutes(r.get("perDayMinutes"))
            if not rule["perSessionMinutes"] and not rule["perDayMinutes"]:
                rule["mode"] = "off"  # a limit with no numbers limits nothing
        until = clean_time(r.get("activeUntil"))
        if until:
            if until > now:
                rule["activeUntil"] = until
            else:
                rule["mode"] = "off"  # a temporary rule that has ended
        p = clean_pass(r.get("pass"))
        if p:
            rule["pass"] = p
        seen.add(rid)
        rules.append(rule)
    config = {"version": 1, "rules": rules, "focus": None, "settings": {"notify": False}}
    f = raw.get("focus")
    if isinstance(f, dict):
        ends = clean_time(f.get("endsAt"))
        if ends > now:
            config["focus"] = {
                "startedAt": clean_time(f.get("startedAt")) or int(now),
                "endsAt": ends,
                "allowed": clean_sites(f.get("allowed"), 300),
            }
    s = raw.get("settings")
    if isinstance(s, dict):
        config["settings"]["notify"] = s.get("notify") is True
    return config


# ---------------------------------------------------------------- files

def read_json(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_json(path, value):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(value, f, indent=1, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def save_config(raw):
    config = clean_config(raw)
    with LOCK:
        old = read_json(CONFIG)
        if isinstance(old, dict) and isinstance(old.get("rules"), list):
            write_json(BACKUP, old)
        write_json(CONFIG, config)
    return config


# ---------------------------------------------------------------- installed apps

APP_FOLDERS = ["/Applications", "/System/Applications", os.path.expanduser("~/Applications")]
if os.environ.get("FOCUS_APP_FOLDERS"):  # for testing
    APP_FOLDERS = os.environ["FOCUS_APP_FOLDERS"].split(":")
_apps_cache = {"at": 0, "list": []}


def read_app(path):
    try:
        with open(os.path.join(path, "Contents", "Info.plist"), "rb") as f:
            info = plistlib.load(f)
    except Exception:
        return None
    bundle_id = info.get("CFBundleIdentifier")
    process = info.get("CFBundleExecutable")
    if not isinstance(bundle_id, str) or not isinstance(process, str):
        return None
    name = os.path.basename(path)[:-4]
    return {"name": name, "bundleId": bundle_id, "process": process, "appPath": path}


def list_apps():
    if time.time() - _apps_cache["at"] < 60:
        return _apps_cache["list"]
    found, seen = [], set()
    for folder in APP_FOLDERS:
        try:
            entries = sorted(os.listdir(folder))
        except OSError:
            continue
        paths = []
        for e in entries:
            full = os.path.join(folder, e)
            if e.endswith(".app"):
                paths.append(full)
            elif os.path.isdir(full) and not e.startswith("."):
                try:  # one level down, e.g. Utilities
                    paths += [os.path.join(full, x) for x in sorted(os.listdir(full)) if x.endswith(".app")]
                except OSError:
                    pass
        for p in paths:
            app = read_app(p)
            if app and app["bundleId"] not in seen:
                seen.add(app["bundleId"])
                found.append(app)
    found.sort(key=lambda a: a["name"].lower())
    _apps_cache.update(at=time.time(), list=found)
    return found


# ---------------------------------------------------------------- web server

class Handler(BaseHTTPRequestHandler):
    server_version = "focus-panel"
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def send(self, code, body, content_type="application/json; charset=utf-8"):
        data = body if isinstance(body, bytes) else body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, code, value):
        self.send(code, json.dumps(value, ensure_ascii=False))

    def host_ok(self):
        return self.headers.get("Host", "") in ALLOWED_HOSTS

    def do_GET(self):
        if not self.host_ok():
            return self.send_json(403, {"error": "wrong address"})
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            try:
                with open(PAGE, "r", encoding="utf-8") as f:
                    page = f.read()
            except OSError:
                return self.send(500, "panel.html is missing", "text/plain; charset=utf-8")
            return self.send(200, page.replace("__FOCUS_TOKEN__", TOKEN), "text/html; charset=utf-8")
        if path == "/api/state":
            return self.send_json(200, {"config": read_json(CONFIG), "status": read_json(STATUS), "now": int(time.time() * 1000)})
        if path == "/api/apps":
            return self.send_json(200, {"apps": list_apps()})
        return self.send_json(404, {"error": "not found"})

    def do_POST(self):
        # Read what was sent first, so a refused request can't confuse the next one.
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if length < 0 or length > MAX_BODY:
            self.close_connection = True
            return self.send_json(413, {"error": "too large"})
        body = self.rfile.read(length)
        if not self.host_ok():
            return self.send_json(403, {"error": "wrong address"})
        if self.path.split("?", 1)[0] != "/api/config":
            return self.send_json(404, {"error": "not found"})
        if not secrets.compare_digest(self.headers.get("X-Focus-Token", ""), TOKEN):
            return self.send_json(403, {"error": "reload"})  # page is from before a restart
        try:
            config = save_config(json.loads(body.decode("utf-8")))
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "could not read those settings"})
        except OSError as e:
            return self.send_json(500, {"error": "could not save: %s" % e})
        return self.send_json(200, {"config": config, "now": int(time.time() * 1000)})


def main():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    server.daemon_threads = True
    print("focus panel on http://localhost:%d" % PORT, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "check":
        c = read_json(CONFIG)
        print("panel ok; settings file %s; %d apps found" % ("readable" if c else "NOT readable", len(list_apps())))
    else:
        main()
