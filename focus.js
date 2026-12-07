// focus! for Mac (JavaScript for Automation).
// Every second, looks at the open tabs in every running browser and:
//  - closes any tab on YouTube Shorts or on a site in BLOCKED_SITES right away;
//  - closes the tabs of a site in LIMITED_SITES when it goes over its time
//    limit for one sitting, or for the day (then it stays blocked until
//    midnight);
//  - quits an app in BLOCKED_APPS as soon as it is opened;
//  - quits an app in LIMITED_APPS when it goes over its time limit for one
//    sitting, or for the day (then it is quit whenever opened until midnight).
// It closes things quietly, without notifications.
// Normal YouTube videos (youtube.com/watch?v=...) are left alone.

ObjC.import('Foundation');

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

// Whole sites to close right away, including any of their subdomains.
const BLOCKED_SITES = [
  'instagram.com',
  'gauntle.com',
  'tetr.io',
  'tetris.com',
  'setwithforks.com',
  'mahjongsoul.game.yo-star.com', // Mahjong Soul (global)
  'mahjongsoul.com',              // Mahjong Soul (Japanese site and server)
  'discord.com',
  'discord.gg',                   // Discord invite links
];

// Desktop apps to quit as soon as they are opened.
const BLOCKED_APPS = {
  Signal: { bundleId: 'org.whispersystems.signal-desktop', process: 'Signal' },
};

// Desktop apps with time limits. Time counts while the app is open (running).
// perSessionMinutes: quit after this long in one sitting (quitting it for less
// than GRACE_SECONDS doesn't end the sitting). perDayMinutes: once used up,
// quit whenever it is opened, until midnight.
const LIMITED_APPS = {
  Messages: { bundleId: 'com.apple.MobileSMS', process: 'Messages', perSessionMinutes: 3, perDayMinutes: 20 },
};

// Temporary changes to an app's limits, each until a set time (milliseconds
// since 1970). perSessionMinutes 0 means no sitting limit.
// Example: Messages: { until: 1796446800000, perSessionMinutes: 0, perDayMinutes: 40 },
const APP_LIMIT_CHANGES = {
  Messages: { until: 1796706000000, perSessionMinutes: 0, perDayMinutes: 24 * 60 }, // no limits until midnight starting Tue Dec 8 (New York time)
};

function currentAppLimits(name, now) {
  const change = APP_LIMIT_CHANGES[name];
  if (change && change.until > now) return change;
  return LIMITED_APPS[name];
}

// Apps from BLOCKED_APPS that are allowed until a set time (milliseconds
// since 1970). After that time they are quit again whenever they're open.
// Example: Messages: 1795755600000,
const APPS_ALLOWED_UNTIL = {
};

// Apps from BLOCKED_APPS allowed for some minutes of use (time while open)
// until a set time. Once the minutes are used up, they are quit again
// whenever they're open. Example: Messages: { until: 1796101200000, minutes: 10 },
const APP_MINUTES_ALLOWED = {
};

// Sites from BLOCKED_SITES that are allowed again until a set time
// (milliseconds since 1970). After that time they are blocked again.
// Example: 'gauntle.com': 1795289216514,
const PAUSED_UNTIL = {
  'discord.com': 1796706000000, // midnight starting Tue Dec 8 (New York time)
  'discord.gg': 1796706000000,
};

function isPaused(site) {
  return (PAUSED_UNTIL[site] || 0) > Date.now();
}

// Sites with time limits. Time counts only while the site is open in a tab
// (any browser, any number of tabs).
//  perSessionMinutes: its tabs are closed after this long in one sitting.
//    Closing it for less than GRACE_SECONDS doesn't end the sitting.
//  perDayMinutes: once used up, it is closed whenever it is opened, until
//    midnight (local time), when every site starts the day fresh.
const LIMITED_SITES = {
  Amazon: { sites: ['amazon.com'], perSessionMinutes: 2, perDayMinutes: 10 },
  RNGdle: { sites: ['rngdle.com'], perDayMinutes: 1 },
  Gmail: { sites: ['mail.google.com', 'gmail.com'], perSessionMinutes: 3, perDayMinutes: 15 },
  Outlook: {
    sites: ['outlook.com', 'outlook.live.com', 'outlook.office.com', 'outlook.office365.com', 'outlook.cloud.microsoft'],
    perSessionMinutes: 3,
    perDayMinutes: 15,
  },
};

// Sites from LIMITED_SITES that share one daily limit. Time when more than one
// of them is open at once counts only once.
// Example: 'Substack + Amazon': { members: ['Substack', 'Amazon'], perDayMinutes: 10 },
const SHARED_DAILY_LIMITS = {
};

const GRACE_SECONDS = 60;
// Most time one check can add, so time while the Mac is asleep isn't counted.
const MAX_TICK_SECONDS = 5;
// If an app is still open this long after being asked to quit, it is forced to.
const FORCE_QUIT_SECONDS = 30;

function parseUrl(url) {
  if (!url) return null;
  const m = String(url).match(/^https?:\/\/(?:[^\/?#@]*@)?([^\/?#:]+)(?::\d+)?(\/[^?#]*)?/i);
  if (!m) return null;
  return { host: m[1].toLowerCase().replace(/\.$/, ''), path: m[2] || '/' };
}

function onSite(host, site) {
  return host === site || host.endsWith('.' + site);
}

// Focus mode: for a while, close every website except the sites that were
// open when it started, plus FOCUS_ALWAYS_ALLOWED. It starts at the first
// check after it's installed (if that's before startBy) and lasts `minutes`.
// Set to null to turn it off.
const FOCUS_MODE = { id: '2026-12-07 16:17', minutes: 60, startBy: 1796680083178 };
const FOCUS_ALWAYS_ALLOWED = [
  'claude.ai', 'claude.com',                    // Claude
  'google.com',                                 // Google search (www.google.com)
  'accounts.google.com', 'login.microsoftonline.com', 'login.live.com', // sign-in pages
];

function plainHost(host) {
  return host.replace(/^www\./, '');
}

function focusAllows(url, focus) {
  const u = parseUrl(url);
  if (!u) return true; // not a web page (new tab, settings, files)
  const host = plainHost(u.host);
  if (focus.hosts.indexOf(host) >= 0) return true;
  if (FOCUS_ALWAYS_ALLOWED.some((site) => site === 'google.com' ? host === 'google.com' : onSite(host, site))) return true;
  return false;
}

function shouldClose(url) {
  const u = parseUrl(url);
  if (!u) return false;
  if (BLOCKED_SITES.some((site) => onSite(u.host, site) && !isPaused(site))) return true;
  if (onSite(u.host, 'youtube.com') && /^\/shorts(\/|$)/i.test(u.path)) return true;
  return false;
}

// Sites from LIMITED_SITES whose limits are off until a set time (milliseconds
// since 1970). Until then they are treated like any other site: not timed,
// not closed, and their time doesn't count toward a shared daily limit.
// Example: Substack: 1795755600000,
const LIMITS_OFF_UNTIL = {
};

// Temporary changes to a site's limits, each until a set time (milliseconds
// since 1970). perSessionMinutes 0 means no sitting limit. ownDailyLimit:
// counted on its own instead of in a shared daily limit.
// Example: Amazon: { until: 1795928400000, perSessionMinutes: 0, perDayMinutes: 60, ownDailyLimit: true },
const LIMIT_CHANGES = {
};

function currentLimits(name) {
  const change = LIMIT_CHANGES[name];
  if (change && change.until > Date.now()) return change;
  return LIMITED_SITES[name];
}

function limitsOff(name) {
  return (LIMITS_OFF_UNTIL[name] || 0) > Date.now();
}

function limitedGroupFor(url) {
  const u = parseUrl(url);
  if (!u) return null;
  for (const name in LIMITED_SITES) {
    if (LIMITED_SITES[name].sites.some((site) => onSite(u.host, site))) {
      return limitsOff(name) ? null : name;
    }
  }
  return null;
}

const me = Application.currentApplication();
me.includeStandardAdditions = true;

const apps = {};
function getApp(id) {
  if (!(id in apps)) {
    try { apps[id] = Application(id); } catch (e) { apps[id] = null; } // not installed
  }
  return apps[id];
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

// The local date, e.g. "2026-11-22". Daily limits reset when it changes.
function dayKey(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

// Where a site's daily time is counted: its own name, or the shared limit it's in.
function dailyBucket(name) {
  const limits = currentLimits(name);
  if (!limits.ownDailyLimit) {
    for (const shared in SHARED_DAILY_LIMITS) {
      const limit = SHARED_DAILY_LIMITS[shared];
      if (limit.members.indexOf(name) >= 0) return { key: shared, minutes: limit.perDayMinutes };
    }
  }
  return { key: name, minutes: limits.perDayMinutes };
}

function usedUpToday(state, name) {
  const bucket = dailyBucket(name);
  if (!bucket.minutes) return false; // no daily limit
  return (state.used[bucket.key] || 0) >= bucket.minutes * 60 * 1000;
}

// state = {
//   day: the date the "used" numbers are for,
//   used: { name: milliseconds open today },
//   sessions: { name: { used: milliseconds open this sitting, lastSeen } },
//   lastTick: time of the previous check,
// }
function checkOnce(state) {
  const now = Date.now();
  const today = dayKey(now);
  if (state.day !== today) {
    state.day = today;
    state.used = {};
  }
  const tick = state.lastTick ? Math.min(Math.max(now - state.lastTick, 0), MAX_TICK_SECONDS * 1000) : 0;
  state.lastTick = now;

  // Start focus mode, noting the sites of every tab open right now.
  if (FOCUS_MODE && (!state.focus || state.focus.id !== FOCUS_MODE.id) && now <= FOCUS_MODE.startBy) {
    const hosts = [];
    forEachTab((url) => {
      const u = parseUrl(url);
      if (u && hosts.indexOf(plainHost(u.host)) < 0) hosts.push(plainHost(u.host));
      return false;
    });
    state.focus = { id: FOCUS_MODE.id, startedAt: now, endsAt: now + FOCUS_MODE.minutes * 60 * 1000, hosts: hosts };
  }
  const focusOn = FOCUS_MODE && state.focus && state.focus.id === FOCUS_MODE.id && now < state.focus.endsAt;

  const openNow = {};
  let closed = forEachTab((url) => {
    if (shouldClose(url)) return true;
    if (focusOn && !focusAllows(url, state.focus)) return true;
    const name = limitedGroupFor(url);
    if (!name) return false;
    if (usedUpToday(state, name)) return true; // no time left today
    openNow[name] = true;
    return false;
  });

  const countedThisCheck = {};
  for (const name in LIMITED_SITES) {
    const limits = currentLimits(name);
    const bucket = dailyBucket(name).key;
    let session = state.sessions[name];
    if (session && now - session.lastSeen > GRACE_SECONDS * 1000) {
      delete state.sessions[name]; // closed long enough: that sitting is over
      session = null;
    }
    if (!openNow[name]) continue;

    if (!session) {
      session = state.sessions[name] = { used: 0, lastSeen: now };
    } else {
      session.used += tick;
      if (!countedThisCheck[bucket]) { // shared time counts once per check
        state.used[bucket] = (state.used[bucket] || 0) + tick;
        countedThisCheck[bucket] = true;
      }
      session.lastSeen = now;
    }

    const sessionOver = limits.perSessionMinutes &&
      session.used >= limits.perSessionMinutes * 60 * 1000;
    if (usedUpToday(state, name)) {
      // Out of time for today: close every site that shares this daily limit.
      closed += forEachTab((url) => {
        const other = limitedGroupFor(url);
        return other !== null && dailyBucket(other).key === bucket;
      });
      for (const other in LIMITED_SITES) {
        if (dailyBucket(other).key === bucket) delete state.sessions[other];
      }
    } else if (sessionOver) {
      closed += forEachTab((url) => limitedGroupFor(url) === name);
      delete state.sessions[name];
    }
  }

  closed += quitBlockedApps(now, state, tick);
  closed += checkLimitedApps(now, state, tick);
  return closed;
}

// When each blocked app was last asked to quit (not saved across restarts).
const quitting = {};

// Quits any blocked app that is open. Asks it to quit normally first, and
// forces it if it is still open FORCE_QUIT_SECONDS later. Returns how many
// apps it newly asked to quit.
function quitBlockedApps(now, state, tick) {
  let asked = 0;
  for (const name in BLOCKED_APPS) {
    const info = BLOCKED_APPS[name];
    if ((APPS_ALLOWED_UNTIL[name] || 0) > now || !appIsRunning(info.bundleId)) {
      delete quitting[name];
      continue;
    }
    const allowance = APP_MINUTES_ALLOWED[name];
    if (allowance && allowance.until > now) {
      const key = 'app:' + name;
      const limit = allowance.minutes * 60 * 1000;
      if ((state.used[key] || 0) < limit) {
        state.used[key] = (state.used[key] || 0) + tick;
        if (state.used[key] < limit) {
          delete quitting[name]; // still has minutes left today
          continue;
        }
      }
    }
    const q = quitting[name];
    if (!q) {
      quitApp(info.process, false);
      quitting[name] = { at: now, forced: false };
      asked++;
    } else if (!q.forced && now - q.at > FORCE_QUIT_SECONDS * 1000) {
      quitApp(info.process, true);
      q.forced = true;
    }
  }
  return asked;
}

// Counts time for apps in LIMITED_APPS and quits them when they go over a limit.
// Returns how many apps it newly asked to quit.
function checkLimitedApps(now, state, tick) {
  let asked = 0;
  for (const name in LIMITED_APPS) {
    const info = LIMITED_APPS[name];
    const limits = currentAppLimits(name, now);
    let session = state.sessions[name];
    if (session && now - session.lastSeen > GRACE_SECONDS * 1000) {
      delete state.sessions[name]; // quit long enough: that sitting is over
      session = null;
    }
    if (!appIsRunning(info.bundleId)) {
      delete quitting[name];
      continue;
    }
    const dayLimit = limits.perDayMinutes * 60 * 1000;
    if (!quitting[name] && (state.used[name] || 0) < dayLimit) {
      if (!session) {
        session = state.sessions[name] = { used: 0, lastSeen: now };
      } else {
        session.used += tick;
        state.used[name] = (state.used[name] || 0) + tick;
        session.lastSeen = now;
      }
      const sessionOver = limits.perSessionMinutes > 0 && session.used >= limits.perSessionMinutes * 60 * 1000;
      if (!sessionOver && (state.used[name] || 0) < dayLimit) continue; // time left
      delete state.sessions[name];
    }
    // Over a limit: ask it to quit, and force it if it's still open later.
    const q = quitting[name];
    if (!q) {
      quitApp(info.process, false);
      quitting[name] = { at: now, forced: false };
      asked++;
    } else if (!q.forced && now - q.at > FORCE_QUIT_SECONDS * 1000) {
      quitApp(info.process, true);
      q.forced = true;
    }
  }
  return asked;
}

function appIsRunning(bundleId) {
  const app = getApp(bundleId);
  if (!app) return false; // not installed
  try { return app.running(); } catch (e) { return false; }
}

// Quits an app by its process name. Asks it to quit normally (like Cmd-Q),
// or forces it if force is true.
function quitApp(processName, force) {
  try {
    me.doShellScript('/usr/bin/pkill ' + (force ? '-KILL ' : '') + '-x ' + quoted(processName));
  } catch (e) {
    // Already gone.
  }
}

function quoted(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

// Time used is saved every few seconds and when the script restarts each hour,
// so restarts, reinstalls and reboots don't give back time already used.
const USAGE_FILE = ObjC.unwrap($.NSHomeDirectory()) + '/Library/Application Support/focus!/usage.json';
const SAVE_EVERY_SECONDS = 5;

function loadState() {
  let s = {};
  try {
    const text = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(USAGE_FILE, $.NSUTF8StringEncoding, null));
    if (text) s = JSON.parse(text) || {};
  } catch (e) {
    s = {};
  }
  return {
    day: typeof s.day === 'string' ? s.day : '',
    used: s.used && typeof s.used === 'object' ? s.used : {},
    sessions: s.sessions && typeof s.sessions === 'object' ? s.sessions : {},
    lastTick: typeof s.lastTick === 'number' ? s.lastTick : 0,
    focus: s.focus && typeof s.focus === 'object' && Array.isArray(s.focus.hosts) ? s.focus : null,
  };
}

function saveState(state) {
  try {
    $(JSON.stringify(state)).writeToFileAtomicallyEncodingError(USAGE_FILE, true, $.NSUTF8StringEncoding, null);
  } catch (e) {}
}

function run(argv) {
  // "osascript -l JavaScript focus.js test" checks the script loads, then stops.
  if (argv && argv[0] === 'test') {
    return 'script loads ok';
  }

  // Exit after an hour; the launch agent restarts it straight away.
  // This keeps memory use from slowly creeping up over days.
  const state = loadState();
  const started = Date.now();
  let lastSaved = 0;
  while (Date.now() - started < 60 * 60 * 1000) {
    checkOnce(state);
    if (Date.now() - lastSaved >= SAVE_EVERY_SECONDS * 1000) {
      saveState(state);
      lastSaved = Date.now();
    }
    delay(1);
  }
  saveState(state);
}
