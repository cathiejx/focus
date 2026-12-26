// Test harness: loads focus.js with a fake clock, fake browsers/apps and a fake disk.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'focus.js'), 'utf8');
const DIR = '/Users/test/Library/Application Support/focus!/';

function make(startIso) {
  const h = { clock: new Date(startIso).getTime(), disk: {}, tabs: { chrome: [], safari: [] }, running: {}, cmds: [], notifications: 0, ignoresQuit: {} };
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [h.clock])); } static now() { return h.clock; } }
  const winObj = (list) => (w) => ({ get tabs() { return Object.assign({ url: () => w.slice() }, Object.fromEntries(w.map((_, j) => [j, { close() { w.splice(j, 1); if (!w.length) list.splice(list.indexOf(w), 1); } }]))); } });
  const browser = (name) => ({ running: () => true, windows: () => h.tabs[name].map(winObj(h.tabs[name])) });
  const browsers = { 'com.google.Chrome': browser('chrome'), 'com.apple.Safari': browser('safari') };
  // apps: bundleId -> { process, bundle (folder name) }
  h.apps = {
    'org.whispersystems.signal-desktop': { process: 'Signal', bundle: 'Signal.app' },
    'com.apple.MobileSMS': { process: 'Messages', bundle: 'Messages.app' },
    'com.hnc.Discord': { process: 'Discord', bundle: 'Discord.app' },
    'com.example.long': { process: 'A Very Long Program Name', bundle: 'Veee+ (beta).app' },
  };
  function Application(id) {
    if (browsers[id]) return browsers[id];
    if (h.apps[id]) return { running: () => !!h.running[id] };
    throw new Error("Application can't be found.");
  }
  Application.currentApplication = () => ({
    displayNotification() { h.notifications++; },
    doShellScript(cmd) {
      h.cmds.push(cmd);
      const force = cmd.includes('-KILL');
      for (const id in h.apps) {
        const a = h.apps[id];
        let hit = false;
        const x = cmd.match(/-x '([^']*)'$/);
        if (x && x[1] === a.process) hit = true;
        const f = cmd.match(/-f '([^']*)'$/);
        if (f && new RegExp(f[1]).test('/Applications/' + a.bundle + '/Contents/MacOS/' + a.process)) hit = true;
        if (hit && h.running[id] && (force || !h.ignoresQuit[id])) h.running[id] = false;
      }
      return '';
    },
  });
  const ObjC = { import() {}, unwrap: (x) => x };
  const $ = (text) => ({ writeToFileAtomicallyEncodingError(p) { h.disk[p] = String(text); } });
  $.NSHomeDirectory = () => '/Users/test';
  $.NSUTF8StringEncoding = 4;
  $.NSString = { stringWithContentsOfFileEncodingError: (p) => (p in h.disk ? h.disk[p] : undefined) };
  const api = new Function('Application', 'ObjC', '$', 'delay', 'Date',
    src + '\nreturn { checkOnce, loadState, saveState, currentConfig, normalizeConfig, parsePattern, parseUrl, matches, run, loaded };')(Application, ObjC, $, () => {}, FakeDate);
  h.api = api;
  h.setConfig = (c) => { h.disk[DIR + 'config.json'] = JSON.stringify(c); };
  h.state = null;
  h.start = () => { h.state = api.loadState(); h.last = api.checkOnce(h.state, api.currentConfig()); return h; };
  h.step = (n = 1) => { for (let i = 0; i < n; i++) { h.clock += 1000; h.last = api.checkOnce(h.state, api.currentConfig()); } return h.last; };
  h.at = (iso) => { h.clock = new Date(iso).getTime(); h.last = api.checkOnce(h.state, api.currentConfig()); };
  h.open = (url, b = 'chrome') => { h.tabs[b].push([url]); };
  h.isOpen = (s) => [...h.tabs.chrome.flat(), ...h.tabs.safari.flat()].some((u) => u.includes(s));
  h.closeAll = (s) => { for (const b of ['chrome', 'safari']) { for (let i = h.tabs[b].length - 1; i >= 0; i--) { h.tabs[b][i] = h.tabs[b][i].filter((u) => !u.includes(s)); if (!h.tabs[b][i].length) h.tabs[b].splice(i, 1); } } };
  h.used = (id) => Math.round((h.state.used[id] || 0) / 1000);
  h.restart = () => { api.saveState(h.state); h.state = api.loadState(); };
  return h;
}

let fails = 0;
function check(label, cond) { console.log((cond ? 'ok   ' : 'FAIL ') + label); if (!cond) fails++; }
function done() { console.log(fails ? fails + ' FAILURES' : 'all passed'); process.exit(fails ? 1 : 0); }
const DEFAULT = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'default-config.json'), 'utf8'));
module.exports = { make, check, done, DIR, DEFAULT };
