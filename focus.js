// focus! for Mac (JavaScript for Automation).
//
// Every second this looks at the open tabs in every running browser, and at
// which apps are running, and applies the rules in config.json. The rules are
// edited in the control panel (http://localhost:47600), not in this file.
//
// A rule is about some websites or one app, and is one of:
//   block  - closed as soon as it is opened
//   limit  - allowed for so many minutes per sitting and/or per day
//   off    - kept in the list but not applied
// A rule can also carry a temporary pass: fully unblocked until a set time,
// or given some extra minutes of use; after those its normal rule applies again.
// Focus mode closes every website that isn't on its allowed list.
// Things are closed quietly unless notifications are turned on.

ObjC.import('Foundation');

const VERSION = 3;

const DIR = ObjC.unwrap($.NSHomeDirectory()) + '/Library/Application Support/focus!/';
const CONFIG_FILE = DIR + 'config.json';
const CONFIG_BACKUP_FILE = DIR + 'config.backup.json';
const USAGE_FILE = DIR + 'usage.json';
const STATUS_FILE = DIR + 'status.json';

const BROWSERS = [
  'com.apple.Safari',
  'com.apple.SafariTechnologyPreview',
  'com.google.Chrome',
  'com.google.Chrome.beta',
  'com.google.Chrome.canary',
  'com.microsoft.edgemac',
  'com.brave.Browser',
  'com.vivaldi.Vivaldi',
  'org.chromium.Chromium',
  'company.thebrowser.Browser', // Arc
];

// The control panel itself is never closed, even in focus mode.
const PANEL_HOSTS = ['localhost', '127.0.0.1'];

// If a limited site or app is closed for less than this, the sitting goes on.
const GRACE_SECONDS = 60;
// Most time one check can add, so time while the Mac is asleep isn't counted.
const MAX_TICK_SECONDS = 5;
// If an app is still open this long after being asked to quit, it is forced to.
const FORCE_QUIT_SECONDS = 30;
const SAVE_EVERY_SECONDS = 5;
const STATUS_EVERY_SECONDS = 2;
const STATUS_HEARTBEAT_SECONDS = 10;

// ---------------------------------------------------------------- files

function readFile(path) {
  try {
    const text = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null));
    return typeof text === 'string' ? text : null;
  } catch (e) {
    return null;
  }
}

function writeFile(path, text) {
  try {
    $(text).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null);
  } catch (e) {}
}

// ---------------------------------------------------------------- addresses

function parseUrl(url) {
  if (!url) return null;
  const m = String(url).match(/^https?:\/\/(?:[^\/?#@]*@)?([^\/?#:]+)(?::\d+)?(\/[^?#]*)?/i);
  if (!m) return null;
  return { host: m[1].toLowerCase().replace(/\.$/, ''), path: (m[2] || '/').toLowerCase() };
}

// "example.com" or "example.com/some/path" -> { host, path } ('' = any path).
function parsePattern(text) {
  if (typeof text !== 'string') return null;
  let s = text.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[?#].*$/, '');
  const slash = s.indexOf('/');
  let host = slash < 0 ? s : s.slice(0, slash);
  let path = slash < 0 ? '' : s.slice(slash).replace(/\/+$/, '');
  host = host.replace(/^[^@]*@/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  if (!host || /[^a-z0-9.\-_]/.test(host) || host.indexOf('.') < 0) return null;
  return { host: host, path: path };
}

function onSite(host, site) {
  return host === site || host.endsWith('.' + site);
}

// The pattern's site and all of its subdomains; with a path, only addresses
// under that path ("youtube.com/shorts" matches /shorts and /shorts/abc).
function matches(u, p) {
  if (!onSite(u.host, p.host)) return false;
  if (!p.path) return true;
  return u.path === p.path || u.path.indexOf(p.path + '/') === 0;
}

function isPanel(u) {
  return PANEL_HOSTS.indexOf(u.host) >= 0;
}

// ---------------------------------------------------------------- config

function num(x, fallback) {
  return typeof x === 'number' && isFinite(x) ? x : fallback;
}

function minutesToMs(x) {
  const n = num(x, 0);
  return n > 0 ? Math.round(n * 60 * 1000) : 0;
}

function normalizePass(p) {
  if (!p || typeof p !== 'object') return null;
  const until = num(p.until, 0);
  if (!until) return null;
  if (p.kind === 'open') return { id: String(p.id || until), kind: 'open', until: until };
  if (p.kind === 'budget') {
    const ms = minutesToMs(p.minutes);
    if (!ms) return null;
    return { id: String(p.id || until), kind: 'budget', until: until, budgetMs: ms };
  }
  return null;
}

// Turns whatever is in config.json into a clean set of rules. Anything it
// can't understand is left out rather than guessed at.
function normalizeConfig(raw) {
  const config = { rules: [], focus: null, notify: false };
  if (!raw || typeof raw !== 'object') return config;
  const seen = {};
  const rules = Array.isArray(raw.rules) ? raw.rules : [];
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (!r || typeof r !== 'object') continue;
    const id = typeof r.id === 'string' ? r.id.replace(/[^A-Za-z0-9_\-]/g, '') : '';
    if (!id || seen[id]) continue;
    const rule = {
      id: id,
      kind: r.kind === 'app' ? 'app' : 'site',
      mode: r.mode === 'limit' ? 'limit' : (r.mode === 'off' ? 'off' : 'block'),
      perSessionMs: minutesToMs(r.perSessionMinutes),
      perDayMs: minutesToMs(r.perDayMinutes),
      sittingPerSite: r.sittingPer === 'site',
      activeUntil: num(r.activeUntil, 0),
      pass: normalizePass(r.pass),
    };
    if (rule.kind === 'site') {
      rule.sites = [];
      const sites = Array.isArray(r.sites) ? r.sites : [];
      for (let j = 0; j < sites.length; j++) {
        const p = parsePattern(sites[j]);
        if (p && PANEL_HOSTS.indexOf(p.host) < 0) rule.sites.push(p);
      }
      if (!rule.sites.length) continue;
    } else {
      rule.bundleId = typeof r.bundleId === 'string' ? r.bundleId : '';
      rule.process = typeof r.process === 'string' ? r.process : '';
      rule.appPath = typeof r.appPath === 'string' ? r.appPath.replace(/\/+$/, '') : '';
      if (!rule.bundleId || (!rule.process && !rule.appPath)) continue;
    }
    seen[id] = true;
    config.rules.push(rule);
  }
  const f = raw.focus;
  if (f && typeof f === 'object' && num(f.endsAt, 0)) {
    const allowed = [];
    const list = Array.isArray(f.allowed) ? f.allowed : [];
    for (let i = 0; i < list.length; i++) {
      const p = parsePattern(list[i]);
      if (p) allowed.push(p);
    }
    config.focus = { endsAt: f.endsAt, allowed: allowed };
  }
  config.notify = !!(raw.settings && raw.settings.notify);
  return config;
}

function parseConfigText(text) {
  if (!text) return null;
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rules)) return null;
    return normalizeConfig(raw);
  } catch (e) {
    return null;
  }
}

// Re-reads config.json when it has changed. If the file is missing or broken,
// the last good rules stay in force (or the backup copy, at startup).
const loaded = { text: null, config: null, ok: false };

function currentConfig() {
  const text = readFile(CONFIG_FILE);
  if (text !== null && text === loaded.text && loaded.config) return loaded.config;
  const parsed = parseConfigText(text);
  if (parsed) {
    loaded.text = text;
    loaded.config = parsed;
    loaded.ok = true;
    return parsed;
  }
  loaded.ok = false;
  if (!loaded.config) {
    loaded.config = parseConfigText(readFile(CONFIG_BACKUP_FILE)) || normalizeConfig(null);
  }
  return loaded.config;
}

// ---------------------------------------------------------------- browsers and apps

const me = Application.currentApplication();
me.includeStandardAdditions = true;

// Shows "focus" in bold with a blank line under it. The text under the title
// is U+2800, which looks blank; a truly empty one makes macOS show "Script
// Editor" as the title instead.
function notify() {
  try {
    me.displayNotification('\u2800', { withTitle: 'focus' });
  } catch (e) {}
}

const apps = {};
function getApp(id) {
  if (!(id in apps)) {
    try { apps[id] = Application(id); } catch (e) { apps[id] = null; } // not installed
  }
  return apps[id];
}

function appIsRunning(bundleId) {
  const app = getApp(bundleId);
  if (!app) return false;
  try { return app.running(); } catch (e) { return false; }
}

// Goes through every tab of every running browser, last to first so closing a
// tab (or a window) doesn't shift the ones still to be checked.
// visit(url) returns true to close that tab. Returns how many tabs it closed.
function forEachTab(visit) {
  let closed = 0;
  for (const id of BROWSERS) {
    const app = getApp(id);
    if (!app) continue;
    try {
      if (!app.running()) continue; // never launch a browser that isn't open
      const wins = app.windows();
      for (let i = wins.length - 1; i >= 0; i--) {
        let urls;
        try { urls = wins[i].tabs.url(); } catch (e) { continue; } // e.g. a settings window
        for (let j = urls.length - 1; j >= 0; j--) {
          if (visit(urls[j])) {
            try { wins[i].tabs[j].close(); closed++; } catch (e) {}
          }
        }
      }
    } catch (e) {
      // Browser busy, quitting, or permission not granted yet. Try again next pass.
    }
  }
  return closed;
}

function quoted(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function regexEscaped(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Quits an app: asks it to quit normally (like Cmd-Q), or forces it.
// Finds it by where its program lives when that is known (so two apps whose
// programs share a name can't be mixed up), otherwise by its process name.
function quitApp(rule, force) {
  const signal = force ? '-KILL ' : '';
  let cmd;
  if (rule.appPath) {
    // e.g. "/Discord\.app/Contents/MacOS/": the app's own program, wherever
    // the app is kept, and not the helper programs nested inside it.
    const bundle = rule.appPath.slice(rule.appPath.lastIndexOf('/') + 1);
    cmd = '/usr/bin/pkill ' + signal + '-f ' + quoted('/' + regexEscaped(bundle) + '/Contents/MacOS/');
  } else {
    cmd = '/usr/bin/pkill ' + signal + '-x ' + quoted(rule.process);
  }
  try {
    me.doShellScript(cmd);
  } catch (e) {
    // Already gone.
  }
}

// ---------------------------------------------------------------- rules

// The local date, e.g. "2026-11-22". Daily limits reset when it changes.
function dayKey(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

// What a rule asks for right now:
//   ignore - leave it alone        block  - close it
//   budget - open, counting minutes against its pass
//   limit  - open, counting minutes against its sitting and daily limits
function verdict(rule, state, now) {
  const pass = rule.pass && rule.pass.until > now ? rule.pass : null;
  if (pass && pass.kind === 'open') return 'ignore';
  if (pass && pass.kind === 'budget') {
    if ((state.passUsed[pass.id] || 0) < pass.budgetMs) return 'budget';
    // Extra minutes used up: back to the rule's own block or limits.
    if (rule.mode === 'off') return 'block';
  }
  if (rule.mode === 'off') return 'ignore';
  if (rule.activeUntil && rule.activeUntil <= now) return 'ignore'; // a temporary rule that has ended
  if (rule.mode === 'block') return 'block';
  if (rule.perDayMs && (state.used[rule.id] || 0) >= rule.perDayMs) return 'block'; // used up today
  return 'limit';
}

function siteIndex(rule, u) {
  for (let i = 0; i < rule.sites.length; i++) {
    if (matches(u, rule.sites[i])) return i;
  }
  return -1;
}

// Sitting timers are kept per rule, or per site when the rule says each site
// gets its own.
function sessionKey(rule, index) {
  return rule.sittingPerSite ? rule.id + '|' + index : rule.id;
}

// When each app was last asked to quit (not saved across restarts).
const quitting = {};

function askToQuit(rule, now) {
  const q = quitting[rule.id];
  if (!q) {
    quitApp(rule, false);
    quitting[rule.id] = { at: now };
    return 1;
  }
  if (now - q.at > FORCE_QUIT_SECONDS * 1000) {
    quitApp(rule, true);
    q.at = now;
  }
  return 0;
}

// state = {
//   day: the date the "used" numbers are for,
//   used: { ruleId: milliseconds open today },
//   sessions: { key: { used: milliseconds open this sitting, lastSeen } },
//   passUsed: { passId: milliseconds used of a minutes pass },
//   lastTick: time of the previous check,
// }
// Returns a summary of what it saw, for the control panel.
function checkOnce(state, config) {
  const now = Date.now();
  const today = dayKey(now);
  if (state.day !== today) {
    state.day = today;
    state.used = {};
  }
  const tick = state.lastTick ? Math.min(Math.max(now - state.lastTick, 0), MAX_TICK_SECONDS * 1000) : 0;
  state.lastTick = now;

  const focusOn = !!(config.focus && config.focus.endsAt > now);
  const siteRules = [];
  const appRules = [];
  const verdicts = {};
  for (const rule of config.rules) {
    verdicts[rule.id] = verdict(rule, state, now);
    (rule.kind === 'app' ? appRules : siteRules).push(rule);
  }

  // Sittings that have been closed long enough are over.
  for (const key in state.sessions) {
    if (now - state.sessions[key].lastSeen > GRACE_SECONDS * 1000) delete state.sessions[key];
  }

  // First look at every tab: close what is blocked, note what is open.
  const openHosts = {};
  const openRules = {};     // ruleId -> true, for budget and limit rules seen open
  const openSessions = {};  // session key -> { rule, index }
  let closed = forEachTab((url) => {
    const u = parseUrl(url);
    if (!u || isPanel(u)) return false;
    openHosts[u.host] = true;
    if (focusOn && !config.focus.allowed.some((p) => matches(u, p))) return true;
    let close = false;
    for (const rule of siteRules) {
      const v = verdicts[rule.id];
      if (v === 'ignore') continue;
      const index = siteIndex(rule, u);
      if (index < 0) continue;
      if (v === 'block') { close = true; continue; }
      openRules[rule.id] = true;
      if (v === 'limit') openSessions[sessionKey(rule, index)] = { rule: rule, index: index };
    }
    return close;
  });

  // Then count time for what is open, and note anything that has run out.
  const toClose = []; // { rule, index } (index -1 = all of the rule's sites)
  for (const rule of siteRules) {
    if (!openRules[rule.id]) continue;
    if (verdicts[rule.id] === 'budget') {
      const pass = rule.pass;
      state.passUsed[pass.id] = (state.passUsed[pass.id] || 0) + tick;
      if (state.passUsed[pass.id] >= pass.budgetMs) toClose.push({ rule: rule, index: -1 });
      continue;
    }
    // A limited rule.
    let counted = false;
    const mine = [];
    for (const key in openSessions) {
      if (openSessions[key].rule !== rule) continue;
      mine.push(key);
      const session = state.sessions[key];
      if (!session) {
        state.sessions[key] = { used: 0, lastSeen: now };
      } else {
        session.used += tick;
        session.lastSeen = now;
        counted = true;
      }
    }
    if (counted) state.used[rule.id] = (state.used[rule.id] || 0) + tick; // once, however many sites are open
    if (rule.perDayMs && (state.used[rule.id] || 0) >= rule.perDayMs) {
      toClose.push({ rule: rule, index: -1 });
      for (const key of mine) delete state.sessions[key];
      continue;
    }
    if (!rule.perSessionMs) continue;
    for (const key of mine) {
      if (state.sessions[key].used >= rule.perSessionMs) {
        toClose.push({ rule: rule, index: rule.sittingPerSite ? openSessions[key].index : -1 });
        delete state.sessions[key];
      }
    }
  }
  if (toClose.length) {
    closed += forEachTab((url) => {
      const u = parseUrl(url);
      if (!u || isPanel(u)) return false;
      for (const c of toClose) {
        const index = siteIndex(c.rule, u);
        if (index >= 0 && (c.index < 0 || c.index === index)) return true;
      }
      return false;
    });
  }

  // Apps.
  const running = {};
  for (const rule of appRules) {
    const v = verdicts[rule.id];
    if (!appIsRunning(rule.bundleId)) {
      delete quitting[rule.id];
      continue;
    }
    running[rule.id] = true;
    if (v === 'ignore') {
      delete quitting[rule.id];
      continue;
    }
    if (v === 'budget') {
      const pass = rule.pass;
      state.passUsed[pass.id] = (state.passUsed[pass.id] || 0) + tick;
      if (state.passUsed[pass.id] < pass.budgetMs) {
        delete quitting[rule.id];
        continue;
      }
    } else if (v === 'limit' && !quitting[rule.id]) {
      let session = state.sessions[rule.id];
      if (!session) {
        session = state.sessions[rule.id] = { used: 0, lastSeen: now };
      } else {
        session.used += tick;
        session.lastSeen = now;
        state.used[rule.id] = (state.used[rule.id] || 0) + tick;
      }
      const sessionOver = rule.perSessionMs > 0 && session.used >= rule.perSessionMs;
      const dayOver = rule.perDayMs > 0 && (state.used[rule.id] || 0) >= rule.perDayMs;
      if (!sessionOver && !dayOver) continue; // time left
      delete state.sessions[rule.id];
    }
    closed += askToQuit(rule, now);
  }

  // Forget minute passes that no longer exist.
  const livePasses = {};
  for (const rule of config.rules) {
    if (rule.pass) livePasses[rule.pass.id] = true;
  }
  for (const id in state.passUsed) {
    if (!livePasses[id]) delete state.passUsed[id];
  }

  if (closed > 0 && config.notify) notify();

  // A summary for the control panel.
  const summary = { day: state.day, version: VERSION, configOk: loaded.ok, focusOn: focusOn, openHosts: Object.keys(openHosts).sort(), rules: {} };
  for (const rule of config.rules) {
    let sitting = 0;
    for (const key in state.sessions) {
      if (key === rule.id || key.indexOf(rule.id + '|') === 0) sitting = Math.max(sitting, state.sessions[key].used);
    }
    summary.rules[rule.id] = {
      now: verdict(rule, state, now),
      open: !!(openRules[rule.id] || running[rule.id]),
      usedToday: state.used[rule.id] || 0,
      sitting: sitting,
      passUsed: rule.pass ? (state.passUsed[rule.pass.id] || 0) : 0,
    };
  }
  return summary;
}

// ---------------------------------------------------------------- saved state

// Time used is saved every few seconds and when the script restarts each hour,
// so restarts, reinstalls and reboots don't give back time already used.
function loadState() {
  let s = {};
  try {
    const text = readFile(USAGE_FILE);
    if (text) s = JSON.parse(text) || {};
  } catch (e) {
    s = {};
  }
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  return {
    day: typeof s.day === 'string' ? s.day : '',
    used: obj(s.used),
    sessions: obj(s.sessions),
    passUsed: obj(s.passUsed),
    lastTick: typeof s.lastTick === 'number' ? s.lastTick : 0,
  };
}

function saveState(state) {
  writeFile(USAGE_FILE, JSON.stringify(state));
}

function run(argv) {
  // "osascript -l JavaScript focus.js test" checks the script loads, then stops.
  if (argv && argv[0] === 'test') {
    return 'script loads ok';
  }
  // "... focus.js check" reads config.json and says what it found.
  if (argv && argv[0] === 'check') {
    const c = currentConfig();
    const count = (kind, mode) => c.rules.filter((r) => r.kind === kind && r.mode === mode).length;
    return (loaded.ok ? 'config ok: ' : 'CONFIG NOT READABLE, using fallback: ') + c.rules.length + ' rules (' +
      count('site', 'block') + ' blocked sites, ' + count('site', 'limit') + ' limited sites, ' +
      count('app', 'block') + ' blocked apps, ' + count('app', 'limit') + ' limited apps); focus mode ' +
      (c.focus && c.focus.endsAt > Date.now() ? 'ON with ' + c.focus.allowed.length + ' allowed sites' : 'off');
  }

  // Exit after an hour; the launch agent restarts it straight away.
  // This keeps memory use from slowly creeping up over days.
  const state = loadState();
  const started = Date.now();
  let lastSaved = 0;
  let lastStatusAt = 0;
  let lastStatusText = '';
  while (Date.now() - started < 60 * 60 * 1000) {
    const summary = checkOnce(state, currentConfig());
    const now = Date.now();
    if (now - lastSaved >= SAVE_EVERY_SECONDS * 1000) {
      saveState(state);
      lastSaved = now;
    }
    if (now - lastStatusAt >= STATUS_EVERY_SECONDS * 1000) {
      const text = JSON.stringify(summary);
      if (text !== lastStatusText || now - lastStatusAt >= STATUS_HEARTBEAT_SECONDS * 1000) {
        summary.at = now;
        writeFile(STATUS_FILE, JSON.stringify(summary));
        lastStatusText = text;
        lastStatusAt = now;
      }
    }
    delay(1);
  }
  saveState(state);
}
