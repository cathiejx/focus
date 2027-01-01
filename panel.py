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
LOCK = threading.RLock()

# Making a rule looser takes typing a phrase several times, with a pause between.
MORE_MINUTES = 10
TYPING = {
    # what it's for: phrase, how many times, seconds between each
    "more": {"phrase": "DOOM", "times": 5, "gap": 1},              # 10 more minutes
    "midnight": {"phrase": "I AM THE DOOM", "times": 5, "gap": 1},  # off until midnight
    "edit": {"phrase": "I AM THE DOOM", "times": 5, "gap": 1},      # loosen a rule
    "remove": {"phrase": "THE DOOM IS IRREVERSIBLE", "times": 10, "gap": 10},  # end a limit entirely
}
CHALLENGE_LASTS_SECONDS = 15 * 60
CHALLENGES = {}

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


class NeedsTyping(Exception):
    """This change makes a rule looser, so the phrase has to be typed first."""

    def __init__(self, rule_id, action):
        super().__init__(rule_id)
        self.rule_id = rule_id
        self.action = action


def save_config(raw, ticket=""):
    config = clean_config(raw)
    with LOCK:
        old = read_json(CONFIG)
        if isinstance(old, dict) and isinstance(old.get("rules"), list):
            looser = loosened_rules(clean_config(old), config)
            if looser:
                c = live_challenge(ticket)
                rule_id, need = looser[0]
                enough = ("edit", "remove") if need == "edit" else ("remove",)
                if not (c and len(looser) == 1 and c["rule"] == rule_id and c["action"] in enough
                        and c["count"] >= TYPING[c["action"]]["times"]):
                    raise NeedsTyping(rule_id, need)
                del CHALLENGES[ticket]  # good for one change
            write_json(BACKUP, old)
        write_json(CONFIG, config)
    return config


# ---------------------------------------------------------------- what counts as looser

def covers(pattern, site):
    """Whether everything on `site` is also matched by `pattern`."""
    host, _, path = re.sub(r"^www\.", "", site).partition("/")
    phost, _, ppath = re.sub(r"^www\.", "", pattern).partition("/")
    if re.match(r"^www\.", pattern) and not re.match(r"^www\.", site):
        return False  # www.example.com alone is narrower than example.com
    if host != phost and not host.endswith("." + phost):
        return False
    return not ppath or path == ppath or path.startswith(ppath + "/")


def pass_is_looser(old, new):
    if not new:
        return False
    if not old or old["id"] != new["id"] or old["kind"] != new["kind"] or new["until"] > old["until"]:
        return True
    return new.get("minutes", 0) > old.get("minutes", 0)


def typing_needed(old, new):
    """What has to be typed to turn rule `old` into `new`: "remove" if it ends
    a limit entirely, "edit" if it only loosens it, None if it does neither."""
    if old["mode"] == "off":
        return "edit" if new and pass_is_looser(old.get("pass"), new.get("pass")) else None
    if new is None or new["mode"] == "off" or new["kind"] != old["kind"]:
        return "remove"
    forever = float("inf")
    if (new.get("activeUntil") or forever) < (old.get("activeUntil") or forever):
        return "remove"  # it would end by itself
    if old["kind"] == "site":
        if not all(any(covers(p, s) for p in new["sites"]) for s in old["sites"]):
            return "remove"
    elif any(new.get(k) != old.get(k) for k in ("bundleId", "process", "appPath")):
        return "remove"

    def limits(rule):  # a whole day, or 0, is no limit of that kind
        found = [rule.get(k) or forever for k in ("perSessionMinutes", "perDayMinutes")]
        return [forever if m >= MAX_MINUTES else m for m in found]

    need = None
    if new["mode"] == "limit":
        after = limits(new)
        if old["mode"] == "block":
            need = "remove" if after == [forever, forever] else "edit"
        else:
            for was, now in zip(limits(old), after):
                if now > was:
                    if now == forever:
                        return "remove"
                    need = "edit"
            if new.get("sittingPer") == "site" and old.get("sittingPer") != "site":
                need = need or "edit"
    if pass_is_looser(old.get("pass"), new.get("pass")):
        if new["pass"]["until"] > next_midnight():
            return "remove"
        need = need or "edit"
    return need


def loosened_rules(old, new):
    """[(rule id, what has to be typed)] for every rule that got looser."""
    after = {r["id"]: r for r in new["rules"]}
    needs = [(r["id"], typing_needed(r, after.get(r["id"]))) for r in old["rules"]]
    return [(rid, need) for rid, need in needs if need]


# ---------------------------------------------------------------- typing the phrase

def live_challenge(cid):
    c = CHALLENGES.get(cid)
    return c if c and time.monotonic() - c["started"] < CHALLENGE_LASTS_SECONDS else None


def start_challenge(action, rule_id):
    with LOCK:
        for cid in [k for k in CHALLENGES if not live_challenge(k)]:
            del CHALLENGES[cid]
        cid = secrets.token_hex(12)
        CHALLENGES[cid] = {"action": action, "rule": rule_id, "count": 0, "last": None, "started": time.monotonic()}
    return {"id": cid, "phrase": TYPING[action]["phrase"], "times": TYPING[action]["times"], "gapMs": TYPING[action]["gap"] * 1000}


def type_entry(cid, text):
    """One typed phrase. Returns (http code, answer)."""
    with LOCK:
        c = live_challenge(cid)
        if not c or c["count"] >= TYPING[c["action"]]["times"]:
            return 410, {"error": "That took too long. Start again."}
        now = time.monotonic()
        rules = TYPING[c["action"]]
        if text != rules["phrase"]:
            return 400, {"error": "That isn't the phrase.", "count": c["count"]}
        if c["last"] is not None and now - c["last"] < rules["gap"]:
            return 429, {"error": "Too fast. Wait between each one.", "count": c["count"]}
        if c["count"] + 1 == rules["times"] and c["action"] in ("more", "midnight"):
            config = loosen(c["rule"], c["action"])
            del CHALLENGES[cid]
            if not config:
                return 410, {"error": "That rule isn't there any more."}
            return 200, {"count": rules["times"], "done": True, "config": config}
        c["count"] += 1
        c["last"] = now
        return 200, {"count": c["count"], "done": c["count"] == rules["times"]}


def next_midnight():
    if hasattr(time, "tzset"):
        time.tzset()  # notice if the Mac has changed time zone
    t = time.localtime()
    return int(time.mktime((t.tm_year, t.tm_mon, t.tm_mday + 1, 0, 0, 0, 0, 0, -1))) * 1000


def loosen(rule_id, action):
    """Adds 10 minutes of use, or lifts the rule until midnight."""
    old = read_json(CONFIG)
    config = clean_config(old)
    rule = next((r for r in config["rules"] if r["id"] == rule_id), None)
    if not rule:
        return None
    until = next_midnight()
    p = rule.get("pass")
    if action == "midnight":
        rule["pass"] = {"id": "p" + secrets.token_hex(4), "kind": "open", "until": until}
    elif p and p["kind"] == "budget":  # same id, so minutes already used stay used
        p["minutes"] = clean_minutes(p["minutes"] + MORE_MINUTES)
        p["until"] = max(p["until"], until)
    elif not p:
        rule["pass"] = {"id": "p" + secrets.token_hex(4), "kind": "budget", "until": until, "minutes": MORE_MINUTES}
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
        path = self.path.split("?", 1)[0]
        if path not in ("/api/config", "/api/challenge", "/api/challenge/entry"):
            return self.send_json(404, {"error": "not found"})
        if not secrets.compare_digest(self.headers.get("X-Focus-Token", ""), TOKEN):
            return self.send_json(403, {"error": "reload"})  # page is from before a restart
        try:
            sent = json.loads(body.decode("utf-8"))
            if path != "/api/config":
                if not isinstance(sent, dict):
                    raise ValueError("not an object")
                if path == "/api/challenge/entry":
                    return self.send_json(*type_entry(str(sent.get("id")), sent.get("text")))
                if sent.get("action") not in TYPING:
                    raise ValueError("unknown action")
                return self.send_json(200, start_challenge(sent["action"], clean_id(sent.get("rule"))))
            config = save_config(sent, self.headers.get("X-Focus-Challenge", ""))
        except NeedsTyping as e:
            return self.send_json(403, {"error": "challenge", "rule": e.rule_id, "action": e.action})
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
