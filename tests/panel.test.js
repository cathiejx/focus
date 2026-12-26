// Runs the real panel.py against a temp folder and drives the page in a headless browser.
// Needs Playwright:  npm install playwright   (then: node tests/panel.test.js)
// Set CHROME_PATH to use an already-installed Chrome instead of Playwright's own browser.
const { chromium } = require('playwright');
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-panel-test-'));
const DATA = path.join(TMP, 'data');
const APPS = path.join(TMP, 'apps');
const PORT = 47611;
let fails = 0;
const check = (l, c) => { console.log((c ? 'ok   ' : 'FAIL ') + l); if (!c) fails++; };
const cfg = () => JSON.parse(fs.readFileSync(DATA + '/config.json', 'utf8'));
const rule = (name) => cfg().rules.find((r) => r.name === name);

(async () => {
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(path.join(APPS, 'Discord.app', 'Contents'), { recursive: true });
  fs.mkdirSync(path.join(APPS, 'Utilities', 'Veee+.app', 'Contents'), { recursive: true });
  execSync(`python3 -c "
import plistlib
plistlib.dump({'CFBundleIdentifier':'com.hnc.Discord','CFBundleExecutable':'Discord'}, open(r'${APPS}/Discord.app/Contents/Info.plist','wb'))
plistlib.dump({'CFBundleIdentifier':'com.example.veee','CFBundleExecutable':'Veee Plus Program'}, open(r'${APPS}/Utilities/Veee+.app/Contents/Info.plist','wb'))
"`);
  const config = JSON.parse(fs.readFileSync(ROOT + '/default-config.json', 'utf8'));
  fs.writeFileSync(DATA + '/config.json', JSON.stringify(config));
  const status = { at: Date.now() + 3600e3, day: 'x', version: 2, configOk: true, focusOn: false,
    openHosts: ['canvas.example.edu', 'docs.google.com', 'www.overleaf.com'],
    rules: { Amazon: { now: 'limit', open: true, usedToday: 100000, sitting: 40000, passUsed: 0 }, Outlook: { now: 'block', open: false, usedToday: 900000, sitting: 0, passUsed: 0 } } };
  fs.writeFileSync(DATA + '/status.json', JSON.stringify(status));
  const server = spawn('python3', ['-u', ROOT + '/panel.py'], { env: { ...process.env, FOCUS_DIR: DATA, FOCUS_PORT: String(PORT), FOCUS_APP_FOLDERS: APPS } });
  let serverErr = ''; server.stderr.on('data', (d) => { serverErr += d; });
  await new Promise((r) => setTimeout(r, 1200));
  const base = `http://localhost:${PORT}`;
  try {
    // --- the server's own protections
    let r = await fetch(base + '/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: [] }) });
    check("a change without the page's code is refused", r.status === 403 && cfg().rules.length === 14);
    const out = execSync(`curl -s -o /dev/null -w "%{http_code}" -H "Host: evil.example.com" http://127.0.0.1:${PORT}/api/state`).toString();
    check("requests under another site's name are refused", out === '403');
    check('unknown addresses give 404', (await fetch(base + '/nope')).status === 404);

    const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } : {});
    const page = await browser.newPage({ viewport: { width: 900, height: 1100 } });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(base + '/');
    await page.waitForSelector('.rule');
    check('health shows Running', (await page.textContent('#health-text')) === 'Running');
    const row = (name) => page.locator('.rule', { has: page.locator('.rule-name', { hasText: new RegExp('^' + name.replace('+', '\\+') + '$') }) });
    const text = async (name) => row(name).locator('.state').textContent();
    const closed = (id) => page.waitForSelector('#' + id + ':not([open])', { state: 'attached' });
    check('Instagram shows Blocked', (await text('Instagram')) === 'Blocked');
    check('Amazon shows its limits and time used: ' + await text('Amazon'), (await text('Amazon')) === '2 minutes a sitting, 10 minutes a day. 1:40 used today');
    check('Outlook shows used up: ' + await text('Outlook'), (await text('Outlook')) === '3 minutes a sitting, 15 minutes a day. Used up for today');
    check('RNGdle (daily only): ' + await text('RNGdle'), (await text('RNGdle')) === '1 minute a day');
    check('groups: Blocked, Time limits', JSON.stringify(await page.locator('#rules h3').allTextContents()) === JSON.stringify(['Blocked', 'Time limits']));

    // --- add a website rule with a time limit
    await page.click('#add-rule');
    await page.fill('#rd-sites', 'https://www.Reddit.com/r/all?x=1\nold.reddit.com');
    check('name is suggested from the site', (await page.inputValue('#rd-name')) === 'Reddit /r/all');
    await page.fill('#rd-name', 'Reddit');
    await page.fill('#rd-session', '5');
    check('typing a limit selects "Time limit"', await page.isChecked('input[name=rd-mode][value=limit]'));
    await page.fill('#rd-day', '30'); await page.check('#rd-persite');
    await page.click('#rd-save'); await closed('rule-dialog');
    let x = rule('Reddit');
    check('saved: tidy sites, limits, per-site timers', x && JSON.stringify(x.sites) === JSON.stringify(['reddit.com/r/all', 'old.reddit.com']) && x.mode === 'limit' && x.perSessionMinutes === 5 && x.perDayMinutes === 30 && x.sittingPer === 'site');
    check('shown in the list', (await text('Reddit')) === '5 minutes a sitting, 30 minutes a day');

    // --- validation
    await page.click('#add-rule'); await page.fill('#rd-sites', 'not a site'); await page.click('#rd-save');
    check('a bad address is refused with a message', (await page.textContent('#rd-error')).includes("doesn't look like a site") && await page.locator('#rule-dialog[open]').count() === 1);
    // --- a temporary block, added from the "open now" list
    await page.fill('#rd-sites', ''); await page.click('#rd-open button:has-text("overleaf.com")');
    check('clicking an open site adds it', (await page.inputValue('#rd-sites')) === 'overleaf.com');
    await page.selectOption('#rd-length', 'next'); await page.fill('#rd-next', '2');
    const t0 = Date.now(); await page.click('#rd-save'); await closed('rule-dialog');
    x = rule('Overleaf');
    check('a block "for the next 2 hours" is saved with its end time', x && x.mode === 'block' && Math.abs(x.activeUntil - (t0 + 2 * 3600e3)) < 5000);
    check('...and shown: ' + await text('Overleaf'), /^Blocked until /.test(await text('Overleaf')));

    // --- add an app
    await page.click('#add-rule'); await page.click('#rd-kind-app'); await page.waitForSelector('#rd-app option[value="com.hnc.Discord"]', { state: 'attached' });
    check('installed apps are listed (including one folder down)', JSON.stringify(await page.locator('#rd-app option').allTextContents()) === JSON.stringify(['Choose an app…', 'Discord', 'Veee+']));
    await page.selectOption('#rd-app', 'com.example.veee'); await page.click('#rd-save'); await closed('rule-dialog');
    x = rule('Veee+');
    check('app rule saved with what focus needs to quit it', x && x.kind === 'app' && x.bundleId === 'com.example.veee' && x.process === 'Veee Plus Program' && x.appPath === path.join(APPS, 'Utilities', 'Veee+.app') && x.mode === 'block');

    // --- unblock for 15 minutes, then block again
    await row('Instagram').locator('button:has-text("Unblock")').click();
    await page.selectOption('#pd-until', '15'); const t1 = Date.now(); await page.click('#pd-save'); await closed('pass-dialog');
    x = rule('Instagram');
    check('15-minute unblock saved', x.pass && x.pass.kind === 'open' && Math.abs(x.pass.until - (t1 + 15 * 60e3)) < 5000);
    check('shown: ' + await text('Instagram'), /^Unblocked until /.test(await text('Instagram')));
    await row('Instagram').locator('button:has-text("Block again")').click();
    await page.waitForFunction(() => document.querySelector('#rules').textContent.includes('Block again') === false);
    check('"Block again" removes it', !rule('Instagram').pass && (await text('Instagram')) === 'Blocked');

    // --- minutes of use for an app
    await row('Signal').locator('button:has-text("Unblock")').click();
    await page.fill('#pd-minutes', '5');
    check('typing minutes selects that option', await page.isChecked('input[name=pd-kind][value=budget]'));
    await page.click('#pd-save'); await closed('pass-dialog');
    x = rule('Signal');
    const midnight = new Date(); midnight.setHours(24, 0, 0, 0);
    check('5 minutes of use until midnight saved', x.pass && x.pass.kind === 'budget' && x.pass.minutes === 5 && x.pass.until === midnight.getTime());
    check('shown: ' + await text('Signal'), (await text('Signal')) === '5:00 of use left, until midnight');
    check('Signal keeps its quit-by-name method (no app path added)', !x.appPath && x.process === 'Signal');

    // --- lift limits on a limited rule until midnight
    await row('Messages').locator('button:has-text("Unblock")').click();
    check('wording for a limited rule', (await page.textContent('#pd-open-label')) === 'Lift its limits');
    await page.click('#pd-save'); await closed('pass-dialog');
    check('Messages unlimited until midnight: ' + await text('Messages'), rule('Messages').pass.until === midnight.getTime() && (await text('Messages')) === 'Unblocked until midnight');

    // --- edit, turn off, remove
    await row('Tetris').locator('button:has-text("Edit")').click();
    await page.check('input[name=rd-mode][value=off]'); await page.click('#rd-save'); await closed('rule-dialog');
    check('a rule can be turned off', rule('Tetris').mode === 'off' && (await text('Tetris')) === 'Off' && (await page.locator('#rules h3').allTextContents()).includes('Off'));
    await row('Gauntle').locator('button:has-text("Edit")').click();
    await page.click('#rd-remove');
    check('Remove asks for a second click', (await page.textContent('#rd-remove')) === 'Click again to remove' && !!rule('Gauntle'));
    await page.click('#rd-remove'); await closed('rule-dialog');
    check('removed', !rule('Gauntle'));
    await row('Amazon').locator('button:has-text("Edit")').click();
    check('editing shows current limits', (await page.inputValue('#rd-session')) === '2' && (await page.inputValue('#rd-day')) === '10' && (await page.inputValue('#rd-sites')) === 'amazon.com');
    await page.fill('#rd-day', '1'); await page.click('#rd-save');
    check('a sitting longer than the day is refused', (await page.textContent('#rd-error')).includes("can't be longer"));
    await page.fill('#rd-day', '20'); await page.click('#rd-save'); await closed('rule-dialog');
    check('edit saved, same rule (time used today is kept)', rule('Amazon').perDayMinutes === 20 && rule('Amazon').id === 'Amazon');

    // --- focus mode
    check('open sites are offered', JSON.stringify(await page.locator('#focus-open .chip').allTextContents()) === JSON.stringify([' canvas.example.edu', ' docs.google.com', ' www.overleaf.com']));
    await page.locator('#focus-open .chip', { hasText: 'docs.google.com' }).locator('input').uncheck();
    await page.fill('#focus-add', 'https://www.Wikipedia.org/wiki/X'); await page.press('#focus-add', 'Enter');
    await page.selectOption('#focus-dur', '25'); await page.uncheck('#allow-signin');
    const t2 = Date.now(); await page.click('#focus-start'); await page.waitForSelector('#focus-on:not([hidden])');
    x = cfg().focus;
    check('focus mode saved: 25 minutes, chosen sites only', x && Math.abs(x.endsAt - (t2 + 25 * 60e3)) < 5000 && JSON.stringify(x.allowed) === JSON.stringify(['claude.ai', 'claude.com', 'www.google.com', 'canvas.example.edu', 'www.overleaf.com', 'wikipedia.org/wiki/x']));
    check('countdown shown: ' + await page.textContent('#focus-left'), /^2[45]:\d\d left$/.test(await page.textContent('#focus-left')));
    await page.click('#focus-extend'); await page.waitForFunction(() => /^(39|40):/.test(document.querySelector('#focus-left').textContent));
    check('"Add 15 minutes" extends it', Math.abs(cfg().focus.endsAt - (t2 + 40 * 60e3)) < 5000);
    await page.fill('#focus-on-add', 'github.com'); await page.click('#focus-on-add-btn');
    await page.waitForFunction(() => document.querySelector('#focus-allowed').textContent.includes('github.com'));
    await page.locator('#focus-allowed .chip', { hasText: 'wikipedia' }).locator('button').click();
    await page.waitForFunction(() => !document.querySelector('#focus-allowed').textContent.includes('wikipedia'));
    check('sites can be added and removed while it runs', cfg().focus.allowed.includes('github.com') && !cfg().focus.allowed.some((s) => s.includes('wikipedia')));
    await page.click('#focus-end'); await page.waitForSelector('#focus-off:not([hidden])');
    check('"End now" turns it off', cfg().focus === null);

    // --- settings, backup, outside edits, stopped engine
    await page.check('#notify'); await new Promise((r) => setTimeout(r, 400));
    check('notification setting saved', cfg().settings.notify === true);
    check('a backup of the previous settings is kept', JSON.parse(fs.readFileSync(DATA + '/config.backup.json', 'utf8')).settings.notify === false);
    const outside = cfg(); outside.rules = outside.rules.filter((r) => r.name !== 'Tetris'); fs.writeFileSync(DATA + '/config.json', JSON.stringify(outside));
    await page.waitForFunction(() => !document.querySelector('#rules').textContent.includes('Tetris'), null, { timeout: 6000 });
    check('changes made elsewhere show up on their own', true);
    status.at = Date.now() - 120e3; fs.writeFileSync(DATA + '/status.json', JSON.stringify(status));
    await page.waitForFunction(() => document.querySelector('#health').classList.contains('bad'), null, { timeout: 6000 });
    check('warns when focus has stopped: ' + await page.textContent('#health-text'), (await page.textContent('#health-text')).includes("isn't running"));
    check('no errors in the page: ' + errors.join(' | '), errors.length === 0);
    await browser.close();
  } finally {
    server.kill();
    if (serverErr.trim()) console.log('server stderr:', serverErr);
    fs.rmSync(TMP, { recursive: true, force: true });
  }
  console.log(fails ? fails + ' FAILURES' : 'all passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('TEST CRASHED', e); process.exit(1); });
