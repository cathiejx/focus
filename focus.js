// focus! for Mac (JavaScript for Automation).
// Every second, looks at the open tabs in every running browser and closes
// any tab that is on YouTube Shorts or on a site in BLOCKED_SITES, then shows
// a notification titled "focus".
// Normal YouTube videos (youtube.com/watch?v=...) are left alone.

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

// Whole sites to close, including any of their subdomains (www., ch., etc.).
const BLOCKED_SITES = [
  'instagram.com',
  'gauntle.com',
  'tetr.io',
  'setwithforks.com',
  'mahjongsoul.game.yo-star.com', // Mahjong Soul (global)
  'mahjongsoul.com',              // Mahjong Soul (Japanese site and server)
];

function onSite(host, site) {
  return host === site || host.endsWith('.' + site);
}

function shouldClose(url) {
  if (!url) return false;
  const m = String(url).match(/^https?:\/\/(?:[^\/?#@]*@)?([^\/?#:]+)(?::\d+)?(\/[^?#]*)?/i);
  if (!m) return false;
  const host = m[1].toLowerCase().replace(/\.$/, '');
  const path = m[2] || '/';
  if (BLOCKED_SITES.some((site) => onSite(host, site))) return true;
  if (onSite(host, 'youtube.com') && /^\/shorts(\/|$)/i.test(path)) return true;
  return false;
}

const me = Application.currentApplication();
me.includeStandardAdditions = true;

// Shows "focus" in bold with a blank line under it.
// The text under the title is U+2800, a character that looks blank. It can't
// be truly empty: macOS then shows "Script Editor" on top and the title below.
const BLANK = '\u2800';
function sendNotification() {
  me.displayNotification(BLANK, { withTitle: 'focus' });
}

function notify() {
  try {
    sendNotification();
  } catch (e) {
    // Notifications turned off; closing the tab still works.
  }
}

const apps = {};
function getApp(id) {
  if (!(id in apps)) {
    try { apps[id] = Application(id); } catch (e) { apps[id] = null; } // not installed
  }
  return apps[id];
}

function checkBrowser(id) {
  const app = getApp(id);
  if (!app) return;
  try {
    if (!app.running()) return; // never launch a browser that isn't open
    const wins = app.windows();
    for (let i = 0; i < wins.length; i++) {
      let urls;
      try { urls = wins[i].tabs.url(); } catch (e) { continue; } // e.g. a settings window
      for (let j = 0; j < urls.length; j++) {
        if (shouldClose(urls[j])) {
          wins[i].tabs[j].close();
          notify();
          return; // tab positions changed; catch any others on the next pass
        }
      }
    }
  } catch (e) {
    // Browser busy, quitting, or permission not granted yet. Try again next pass.
  }
}

function run(argv) {
  // "osascript -l JavaScript focus.js test" sends one notification and stops.
  if (argv && argv[0] === 'test') {
    sendNotification();
    return 'test notification sent';
  }

  // Exit after an hour; the launch agent restarts it straight away.
  // This keeps memory use from slowly creeping up over days.
  const started = Date.now();
  while (Date.now() - started < 60 * 60 * 1000) {
    for (const id of BROWSERS) checkBrowser(id);
    delay(1);
  }
}
