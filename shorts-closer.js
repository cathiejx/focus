// Shorts Closer for Mac (JavaScript for Automation).
// Every second, looks at the open tabs in every running browser and closes
// any tab that is on YouTube Shorts or on Instagram.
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

function shouldClose(url) {
  if (!url) return false;
  const m = String(url).match(/^https?:\/\/(?:[^\/?#@]*@)?([^\/?#:]+)(?::\d+)?(\/[^?#]*)?/i);
  if (!m) return false;
  const host = m[1].toLowerCase();
  const path = m[2] || '/';
  if (/(^|\.)instagram\.com$/.test(host)) return true;
  if (/(^|\.)youtube\.com$/.test(host) && /^\/shorts(\/|$)/i.test(path)) return true;
  return false;
}

const me = Application.currentApplication();
me.includeStandardAdditions = true;

function notify() {
  try {
    me.displayNotification('focus!', { withTitle: 'Shorts Closer' });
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

function run() {
  // Exit after an hour; the launch agent restarts it straight away.
  // This keeps memory use from slowly creeping up over days.
  const started = Date.now();
  while (Date.now() - started < 60 * 60 * 1000) {
    for (const id of BROWSERS) checkBrowser(id);
    delay(1);
  }
}
