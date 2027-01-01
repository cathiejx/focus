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
    // (refusals are tested on purpose, so their log lines are skipped)
    const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && !/status of 4(00|03|29)/.test(m.text())) errors.push(m.text()); });
    await page.goto(base + '/');
    await page.waitForSelector('.rule');
    check('health shows Running', (await page.textContent('#health-text')) === 'Running');
    const row = (name) => page.locator('.rule', { has: page.locator('.rule-name', { hasText: new RegExp('^' + name.replace('+', '\\+') + '$') }) });
    const text = async (name) => row(name).locator('.state').textContent();
    const closed = (id) => page.waitForSelector('#' + id + ':not([open])', { state: 'attached' });
    // Types the phrase the dialog asks for, five times, waiting for the box each time.
    const typeIt = async (phrase, times = 5) => {
      await page.waitForSelector('#type-dialog[open]');
      if ((await page.textContent('#td-phrase')) !== phrase) throw new Error('asked for ' + await page.textContent('#td-phrase') + ', expected ' + phrase);
      for (let i = 1; i <= times; i++) {
        await page.waitForFunction(([n, of]) => !document.querySelector('#td-input').disabled && document.querySelector('#td-help').textContent.includes(': ' + n + ' of ' + of), [i, times]);
        await page.locator('#td-input').pressSequentially(phrase);
      }
      await closed('type-dialog');
    };
    const HARD = 'I AM THE DOOM';
    const HARDEST = 'THE DOOM IS IRREVERSIBLE'; // ten times, ten seconds apart, so this test takes a few minutes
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

    // --- 10 more minutes: DOOM five times
    const midnight = new Date(); midnight.setHours(24, 0, 0, 0);
    await row('Signal').locator('button:has-text("+10 min")').click();
    await page.waitForSelector('#type-dialog[open]');
    await page.locator('#td-input').pressSequentially('doom');
    check('small letters are not accepted', (await page.textContent('#td-error')).includes('capitals') && (await page.textContent('#td-help')).includes('1 of 5'));
    await page.fill('#td-input', '');
    const pasted = await page.evaluate(() => { const i = document.querySelector('#td-input'); return i.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', data: 'DOOM', cancelable: true, bubbles: true })); });
    check('pasting is refused', pasted === false);
    await page.locator('#td-input').pressSequentially('DOOM');
    check('locked after each one', await page.isDisabled('#td-input'));
    await page.waitForFunction(() => document.querySelector('#td-help').textContent.includes('2 of 5'));
    await page.click('#td-cancel'); await closed('type-dialog');
    check('giving up part way changes nothing', !rule('Signal').pass);
    const t1 = Date.now();
    await row('Signal').locator('button:has-text("+10 min")').click(); await typeIt('DOOM');
    check('takes at least 4 seconds of waiting', Date.now() - t1 >= 4000);
    x = rule('Signal');
    check('10 minutes of use until midnight saved', x.pass && x.pass.kind === 'budget' && x.pass.minutes === 10 && x.pass.until === midnight.getTime());
    check('shown: ' + await text('Signal'), (await text('Signal')) === '10:00 of use left, until midnight');
    check('Signal keeps its quit-by-name method (no app path added)', !x.appPath && x.process === 'Signal');
    const firstPass = x.pass.id;
    await row('Signal').locator('button:has-text("+10 min")').click(); await typeIt('DOOM');
    check('doing it again adds 10 more to the same allowance', rule('Signal').pass.minutes === 20 && rule('Signal').pass.id === firstPass);
    await row('Signal').locator('button:has-text("Block again")').click();
    await page.waitForFunction(() => !document.querySelector('#rules').textContent.includes('Block again'));
    check('"Block again" needs no typing', !rule('Signal').pass && (await text('Signal')) === 'Blocked');

    // --- off until midnight: the longer phrase five times
    await row('Messages').locator('button:has-text("Off until midnight")').click(); await typeIt(HARD);
    check('Messages unlimited until midnight: ' + await text('Messages'), rule('Messages').pass.kind === 'open' && rule('Messages').pass.until === midnight.getTime() && (await text('Messages')) === 'Unblocked until midnight');
    check('no more-time buttons while it is off', await row('Messages').locator('button:has-text("+10 min")').count() === 0);

    // --- the server itself insists, whatever the page does
    const api = (url, body, ticket) => page.evaluate(async ([u, b, t]) => { const q = await fetch(u, { method: 'POST', headers: { 'X-Focus-Token': TOKEN, 'X-Focus-Challenge': t || '' }, body: JSON.stringify(b) }); return { status: q.status, data: await q.json() }; }, [url, body, ticket]);
    const before = JSON.stringify(cfg());
    const tryChange = async (label, change, allowed, need = 'remove') => {
      const c = cfg(); change(c, (n) => c.rules.find((q) => q.name === n));
      const q = await api('/api/config', c);
      check((allowed ? 'free: ' : need + ' phrase: ') + label, allowed ? q.status === 200 : (q.status === 403 && q.data.error === 'challenge' && q.data.action === need && JSON.stringify(cfg()) === before));
      fs.writeFileSync(DATA + '/config.json', before);
    };
    await tryChange('raising the daily limit', (c, f) => { f('Amazon').perDayMinutes = 11; }, false, 'edit');
    await tryChange('raising it to a whole day', (c, f) => { f('Amazon').perDayMinutes = 1440; });
    await tryChange('block to a limit that limits nothing', (c, f) => { Object.assign(f('Instagram'), { mode: 'limit', perDayMinutes: 1440 }); });
    await tryChange('removing the sitting limit', (c, f) => { f('Amazon').perSessionMinutes = 0; });
    await tryChange('block to limit', (c, f) => { Object.assign(f('Instagram'), { mode: 'limit', perDayMinutes: 1 }); }, false, 'edit');
    await tryChange('turning off', (c, f) => { f('Instagram').mode = 'off'; });
    await tryChange('removing', (c) => { c.rules = c.rules.filter((q) => q.name !== 'Instagram'); });
    await tryChange('swapping its site for another', (c, f) => { f('Instagram').sites = ['example.com']; });
    await tryChange('narrowing it to one page', (c, f) => { f('Instagram').sites = ['instagram.com/reels']; });
    await tryChange('giving it an end time', (c, f) => { f('Instagram').activeUntil = Date.now() + 60e3; });
    await tryChange('adding an unblock directly', (c, f) => { f('Instagram').pass = { id: 'x', kind: 'open', until: Date.now() + 1000 }; }, false, 'edit');
    await tryChange('adding an unblock that lasts for weeks', (c, f) => { f('Instagram').pass = { id: 'x', kind: 'open', until: Date.now() + 30 * 86400e3 }; });
    await tryChange('pointing an app rule elsewhere', (c, f) => { f('Signal').process = 'Nothing'; });
    await tryChange('lowering a limit', (c, f) => { f('Amazon').perDayMinutes = 5; }, true);
    await tryChange('limit to block', (c, f) => { f('Amazon').mode = 'block'; }, true);
    await tryChange('adding a site to a rule', (c, f) => { f('Instagram').sites.push('threads.net'); }, true);
    await tryChange('renaming', (c, f) => { f('Instagram').name = 'IG'; }, true);
    let ch = (await api('/api/challenge', { action: 'more', rule: 'Instagram' })).data;
    check('a wrong phrase is refused', (await api('/api/challenge/entry', { id: ch.id, text: 'doom' })).status === 400);
    await api('/api/challenge/entry', { id: ch.id, text: 'DOOM' });
    check('a second one straight away is refused', (await api('/api/challenge/entry', { id: ch.id, text: 'DOOM' })).status === 429);
    const slow = (await api('/api/challenge', { action: 'remove', rule: 'Instagram' })).data;
    await api('/api/challenge/entry', { id: slow.id, text: HARDEST }); await new Promise((z) => setTimeout(z, 8500));
    check('the longest phrase is refused again after only 8.5 seconds', (await api('/api/challenge/entry', { id: slow.id, text: HARDEST })).status === 429);
    const un = cfg(); un.rules.find((q) => q.name === 'Instagram').mode = 'off';
    check("an unfinished one can't be used for an edit", (await api('/api/config', un, ch.id)).status === 403);
    ch = (await api('/api/challenge', { action: 'edit', rule: 'Amazon' })).data;
    for (let i = 0; i < 5; i++) { await api('/api/challenge/entry', { id: ch.id, text: HARD }); await new Promise((z) => setTimeout(z, 1020)); }
    const off = cfg(); off.rules.find((q) => q.name === 'Amazon').mode = 'off';
    check("the shorter phrase isn't enough to turn a rule off", (await api('/api/config', off, ch.id)).status === 403);
    check("typing for one rule doesn't loosen another", (await api('/api/config', un, ch.id)).status === 403);
    const am = cfg(); am.rules.find((q) => q.name === 'Amazon').perDayMinutes = 12;
    check('it does loosen that rule, once', (await api('/api/config', am, ch.id)).status === 200 && rule('Amazon').perDayMinutes === 12);
    am.rules.find((q) => q.name === 'Amazon').perDayMinutes = 14;
    check('...and not twice', (await api('/api/config', am, ch.id)).status === 403);
    fs.writeFileSync(DATA + '/config.json', before);
    await page.waitForFunction(() => config.rules.find((q) => q.name === 'Amazon').perDayMinutes === 10);

    // --- edit, turn off, remove
    await row('Tetris').locator('button:has-text("Edit")').click();
    await page.check('input[name=rd-mode][value=off]'); const t3 = Date.now(); await page.click('#rd-save'); await typeIt(HARDEST, 10); await closed('rule-dialog');
    check('turning off takes at least 90 seconds', Date.now() - t3 >= 90e3);
    check('a rule can be turned off', rule('Tetris').mode === 'off' && (await text('Tetris')) === 'Off' && (await page.locator('#rules h3').allTextContents()).includes('Off'));
    await row('Gauntle').locator('button:has-text("Edit")').click();
    await page.click('#rd-remove');
    check('Remove asks for a second click', (await page.textContent('#rd-remove')) === 'Click again to remove' && !!rule('Gauntle'));
    await page.click('#rd-remove'); await typeIt(HARDEST, 10); await closed('rule-dialog');
    check('removed', !rule('Gauntle'));
    await row('Amazon').locator('button:has-text("Edit")').click();
    check('editing shows current limits', (await page.inputValue('#rd-session')) === '2' && (await page.inputValue('#rd-day')) === '10' && (await page.inputValue('#rd-sites')) === 'amazon.com');
    await page.fill('#rd-day', '1'); await page.click('#rd-save');
    check('a sitting longer than the day is refused', (await page.textContent('#rd-error')).includes("can't be longer"));
    await page.fill('#rd-day', '20'); await page.click('#rd-save'); await page.waitForSelector('#type-dialog[open]'); await page.screenshot({ path: process.env.SHOT || path.join(TMP, 's.png') }); await typeIt(HARD); await closed('rule-dialog');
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
