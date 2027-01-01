// Tests for focus.js with a simulated clock, browsers and apps.
// Run with:  TZ=America/New_York node tests/engine.test.js
const { make, check, done, DIR, DEFAULT } = require('./harness');
const MIN = 60 * 1000;

// ---- A. The starting settings, with a focus mode and two unblocks in force ----
console.log('# A. starting settings with a focus mode and unblocks running');
{
  const h = make('2026-12-07T16:40:00-05:00');
  const midnight = new Date('2026-12-08T00:00:00-05:00').getTime();
  const cfg = DEFAULT();
  cfg.rules.find((r) => r.id === 'Discord').pass = { id: 'p-discord', kind: 'open', until: midnight };
  cfg.rules.find((r) => r.id === 'Messages').pass = { id: 'p-messages', kind: 'open', until: midnight };
  cfg.focus = { endsAt: new Date('2026-12-07T17:18:57-05:00').getTime(), allowed: ['docs.google.com', 'canvas.example.edu', 'claude.ai', 'claude.com', 'www.google.com', 'accounts.google.com'] };
  h.setConfig(cfg);
  // a usage file in the older format (with an entry the engine no longer uses)
  h.disk[DIR + 'usage.json'] = JSON.stringify({ day: '2026-12-7', used: { Outlook: 648047, RNGdle: 25874, Gmail: 152035, Messages: 3093850 }, sessions: {}, lastTick: h.clock - 1000, focus: { id: 'x', hosts: ['a.com'] } });
  h.open('https://canvas.example.edu/courses/1'); h.open('https://docs.google.com/document/d/x'); h.open('http://localhost:47600/'); h.open('chrome://newtab/');
  h.running['com.apple.MobileSMS'] = true; h.running['org.whispersystems.signal-desktop'] = true;
  h.start();
  check("today's used time is kept (Outlook 648 s, Gmail 152 s)", h.used('Outlook') === 648 && h.used('Gmail') === 152);
  check('Signal quit right away; Messages left open (unlimited today)', !h.running['org.whispersystems.signal-desktop'] && h.running['com.apple.MobileSMS'] && h.cmds[0] === "/usr/bin/pkill -x 'Signal'");
  h.open('https://en.wikipedia.org/wiki/X'); h.open('https://claude.ai/new'); h.open('https://www.google.com/search?q=x'); h.open('https://mail.google.com/'); h.open('https://discord.com/app'); h.open('https://canvas.example.edu/courses/2');
  h.step();
  check('focus mode on: Wikipedia, Gmail, Discord closed', !h.isOpen('wikipedia') && !h.isOpen('mail.google') && !h.isOpen('discord'));
  check('focus mode: allowed sites, Claude, Google search stay', h.isOpen('courses/1') && h.isOpen('courses/2') && h.isOpen('docs.google') && h.isOpen('claude.ai') && h.isOpen('google.com/search'));
  check('the control panel and the new-tab page are never closed', h.isOpen('localhost:47600') && h.isOpen('chrome://newtab'));
  h.at('2026-12-07T17:18:50-05:00'); h.open('https://en.wikipedia.org/wiki/Y'); h.step();
  check('focus mode still on at 5:18:51', !h.isOpen('wikipedia'));
  h.at('2026-12-07T17:19:00-05:00'); h.open('https://en.wikipedia.org/wiki/Z'); h.open('https://discord.com/app'); h.step();
  check('focus mode ends at 5:19; Discord allowed (unblocked today)', h.isOpen('wikipedia') && h.isOpen('discord'));
  h.open('https://www.instagram.com/'); h.open('https://www.youtube.com/shorts/abc'); h.open('https://m.youtube.com/shorts'); h.open('https://www.youtube.com/watch?v=1'); h.open('https://www.youtube.com/@ch/shorts'); h.open('https://tetr.io/'); h.open('https://game.mahjongsoul.com/'); h.open('https://notinstagram.com/'); h.open('https://www.google.com/search?q=instagram.com');
  h.step();
  check('blocked sites close; Shorts close', !h.isOpen('www.instagram') && !h.isOpen('/shorts/abc') && !h.isOpen('m.youtube') && !h.isOpen('tetr.io') && !h.isOpen('mahjongsoul'));
  check('normal YouTube, channel Shorts tab, look-alike names and searches stay', h.isOpen('watch?v=1') && h.isOpen('@ch/shorts') && h.isOpen('notinstagram') && h.isOpen('q=instagram.com'));
  h.open('https://outlook.office.com/mail/'); h.step(); h.step(179);
  check('Outlook open at 2:59 of a sitting', h.isOpen('outlook'));
  h.step();
  check('Outlook closed at 3:00 of the sitting', !h.isOpen('outlook'));
  for (let k = 0; k < 2 && h.used('Outlook') < 900; k++) { h.step(); h.open('https://outlook.live.com/mail/'); h.step(); h.step(180); }
  check('Outlook stops at 15 min for the day (was at 10:48)', h.used('Outlook') === 900 && !h.isOpen('outlook'));
  h.open('https://outlook.live.com/mail/'); h.step();
  check('Outlook closes right away once used up', !h.isOpen('outlook'));
  h.at('2026-12-08T00:00:01-05:00'); h.step();
  check('after midnight: Discord blocked again', !h.isOpen('discord'));
  check('after midnight: daily time reset', h.used('Outlook') === 0 && h.used('Messages') <= 2);
  h.step(180);
  check('after midnight: Messages back on 3-minute sittings', !h.running['com.apple.MobileSMS']);
  h.open('https://outlook.live.com/mail/'); h.step(5);
  check('after midnight: Outlook allowed again', h.isOpen('outlook'));
}

// ---- B. Limits ----
console.log('# B. time limits');
{
  const h = make('2026-12-10T10:00:00-05:00');
  h.setConfig({ rules: [
    { id: 'Amazon', kind: 'site', sites: ['amazon.com'], mode: 'limit', perSessionMinutes: 2, perDayMinutes: 10 },
    { id: 'RNGdle', kind: 'site', sites: ['rngdle.com'], mode: 'limit', perDayMinutes: 1 },
    { id: 'pair', kind: 'site', sites: ['substack.com', 'example.org'], mode: 'limit', perSessionMinutes: 2, perDayMinutes: 5, sittingPer: 'site' },
    { id: 'sess', kind: 'site', sites: ['only-session.com'], mode: 'limit', perSessionMinutes: 1 },
  ] });
  h.start();
  h.open('https://www.amazon.com/'); h.open('https://smile.amazon.com/x', 'safari'); h.step(); h.step(119);
  check('Amazon (2 tabs, 2 browsers) open at 1:59', h.isOpen('www.amazon') && h.isOpen('smile.amazon'));
  h.step();
  check('both closed at 2:00; counted once (120 s)', !h.isOpen('amazon') && h.used('Amazon') === 120);
  h.step(); h.open('https://www.amazon.com/'); h.step(); h.step(60); h.closeAll('amazon'); h.step(30); h.open('https://www.amazon.com/'); h.step(59);
  check('30 s break keeps the sitting (open at 1:59 of open time)', h.isOpen('amazon'));
  h.step(2);
  check('...closed at 2:00; break not counted', !h.isOpen('amazon') && Math.abs(h.used('Amazon') - 240) <= 2);
  h.step(); h.open('https://www.amazon.com/'); h.step(); h.step(60); h.closeAll('amazon'); h.step(90); h.open('https://www.amazon.com/'); h.step(); h.step(100);
  check('90 s break starts a new sitting', h.isOpen('amazon'));
  h.closeAll('amazon'); h.step(70);
  const before = h.state.used.Amazon;
  h.open('https://www.amazon.com/'); h.step(2); h.clock += 3600 * 1000; h.step();
  check('an hour asleep adds at most 5 s', h.state.used.Amazon - before <= 7000);
  h.closeAll('amazon'); h.step(70);
  h.restart();
  check('used time survives a restart', h.used('Amazon') > 390);
  while (h.used('Amazon') < 600) { h.open('https://www.amazon.com/'); h.step(); h.step(121); h.step(); }
  check('Amazon stops at 10 min', h.used('Amazon') === 600 && !h.isOpen('amazon'));
  h.open('https://rngdle.com/'); h.step(); h.step(30); h.closeAll('rngdle'); h.step(200); h.open('https://www.rngdle.com/'); h.step(); h.step(29);
  check('RNGdle open at 0:59 total', h.isOpen('rngdle'));
  h.step();
  check('RNGdle closed at 1:00 total for the day', !h.isOpen('rngdle'));
  // shared daily limit, separate sittings
  h.open('https://x.substack.com/'); h.step(); h.step(60); h.open('https://example.org/'); h.step(); h.step(59);
  check('Substack at 2:00 closes; example.org (1:00 into its own sitting) stays', !h.isOpen('substack') && h.isOpen('example.org'));
  check('shared daily time counted once while both open (120 s)', h.used('pair') === 120);
  h.step(60);
  check('example.org still open at 1:59 of its own sitting', h.isOpen('example.org'));
  h.step();
  check('example.org closes at its own 2:00', !h.isOpen('example.org') && h.used('pair') === 181);
  h.step(); h.open('https://x.substack.com/'); h.open('https://example.org/'); h.step(); h.step(118);
  check('both open until the shared 5 min run out', h.isOpen('substack') && h.isOpen('example.org'));
  h.step();
  check('at 5 min for the day both close', !h.isOpen('substack') && !h.isOpen('example.org') && h.used('pair') === 300);
  h.open('https://only-session.com/'); h.step(); h.step(60);
  check('a sitting-only limit closes at its sitting length', !h.isOpen('only-session'));
  h.step(); h.open('https://only-session.com/'); h.step(10);
  check('...and can be reopened (no daily limit)', h.isOpen('only-session'));
}

// ---- C. Temporary unblocks, minute passes, temporary blocks, off ----
console.log('# C. passes and temporary rules');
{
  const h = make('2026-12-10T10:00:00-05:00');
  const t0 = h.clock;
  const cfg = { rules: [
    { id: 'ig', kind: 'site', sites: ['instagram.com'], mode: 'block', pass: { id: 'p1', kind: 'open', until: t0 + 15 * MIN } },
    { id: 'dc', kind: 'site', sites: ['discord.com'], mode: 'block', pass: { id: 'p2', kind: 'budget', minutes: 5, until: t0 + 600 * MIN } },
    { id: 'am', kind: 'site', sites: ['amazon.com'], mode: 'limit', perSessionMinutes: 2, perDayMinutes: 10, pass: { id: 'p3', kind: 'budget', minutes: 30, until: t0 + 600 * MIN } },
    { id: 'tw', kind: 'site', sites: ['x.com', 'twitter.com'], mode: 'block', activeUntil: t0 + 60 * MIN },
    { id: 'off', kind: 'site', sites: ['reddit.com'], mode: 'off' },
    { id: 'sig', kind: 'app', bundleId: 'org.whispersystems.signal-desktop', process: 'Signal', mode: 'block', pass: { id: 'p4', kind: 'budget', minutes: 5, until: t0 + 600 * MIN } },
  ] };
  h.setConfig(cfg); h.start();
  h.open('https://www.instagram.com/'); h.open('https://x.com/home'); h.open('https://www.reddit.com/'); h.step(14 * 60);
  check('Instagram open during a 15-minute unblock; X closed (blocked for an hour); Reddit (off) open', h.isOpen('instagram') && !h.isOpen('x.com') && h.isOpen('reddit'));
  h.step(61);
  check('Instagram closes when the 15 minutes end', !h.isOpen('instagram'));
  h.open('https://discord.com/app'); h.step(); h.step(120); h.closeAll('discord'); h.step(300); h.open('https://discord.com/app'); h.step(178);
  check('Discord: 5 minutes of use, split in two, open at 4:59', h.isOpen('discord'));
  h.step(2);
  check('Discord closes when the 5 minutes are used', !h.isOpen('discord'));
  h.open('https://discord.com/app'); h.step();
  check('...and stays blocked afterwards', !h.isOpen('discord'));
  h.open('https://www.amazon.com/'); h.step(); h.step(20 * 60);
  check('Amazon with 30 extra minutes: no 2-minute sitting limit', h.isOpen('amazon'));
  check("pass minutes don't count toward the normal daily limit", h.used('am') === 0);
  h.step(10 * 60);
  check('Amazon closes when the 30 minutes are used', !h.isOpen('amazon'));
  h.open('https://www.amazon.com/'); h.step();
  h.closeAll('amazon');
  h.open('https://twitter.com/'); h.step();
  check('X/Twitter still blocked at 55 minutes', !h.isOpen('twitter'));
  h.step(5 * 60); h.open('https://twitter.com/'); h.step();
  check('X/Twitter block ended after its hour', h.isOpen('twitter'));
  h.open('https://www.amazon.com/'); h.step();
  check('...then can be opened again under its normal limits', h.isOpen('amazon') && h.last.rules.am.now === 'limit');
  h.step(118);
  check('...still open at 1:58', h.isOpen('amazon'));
  h.step(3);
  check('...and closes after its 2-minute sitting', !h.isOpen('amazon'));
  cfg.rules[2].pass.minutes = 40; h.setConfig(cfg); h.open('https://www.amazon.com/'); h.step(); h.step(9 * 60);
  check('10 more minutes added to the same pass: open at 9:00', h.isOpen('amazon'));
  h.step(62);
  check('...closed once those are used', !h.isOpen('amazon'));
  h.running['org.whispersystems.signal-desktop'] = true; h.step(299);
  check('Signal: 5 minutes of use, open at 4:59', h.running['org.whispersystems.signal-desktop']);
  h.step(2);
  check('Signal quit when its 5 minutes are used', !h.running['org.whispersystems.signal-desktop']);
  h.step(); h.running['org.whispersystems.signal-desktop'] = true; h.step();
  check('Signal quit right away after that', !h.running['org.whispersystems.signal-desktop']);
  h.at(new Date(t0 + 601 * MIN).toISOString()); h.open('https://www.amazon.com/'); h.step(); h.step(119);
  check('after the pass ends Amazon is back on its normal limits (open at 1:59)', h.isOpen('amazon'));
  h.step(1);
  check('...closed at 2:00', !h.isOpen('amazon'));
  // rule changes while running are picked up within a second
  cfg.rules[4].mode = 'block'; h.setConfig(cfg); h.step();
  check('a rule change in the settings file is picked up at once (Reddit now blocked)', !h.isOpen('reddit'));
  h.disk[DIR + 'config.json'] = '{ this is not json'; h.open('https://www.reddit.com/'); h.step();
  check('a broken settings file keeps the last good rules', !h.isOpen('reddit') && h.last.configOk === false);
  delete h.disk[DIR + 'config.json']; h.open('https://www.reddit.com/'); h.step();
  check('a missing settings file keeps the last good rules', !h.isOpen('reddit'));
  check('no notifications by default', h.notifications === 0);
  cfg.settings = { notify: true }; h.setConfig(cfg); h.open('https://www.reddit.com/'); h.step();
  check('one notification per close when turned on', h.notifications === 1 && h.last.configOk === true);
}

// ---- D. Apps ----
console.log('# D. apps');
{
  const h = make('2026-12-10T10:00:00-05:00');
  h.setConfig({ rules: [
    { id: 'Messages', kind: 'app', bundleId: 'com.apple.MobileSMS', process: 'Messages', mode: 'limit', perSessionMinutes: 3, perDayMinutes: 20 },
    { id: 'dapp', kind: 'app', bundleId: 'com.hnc.Discord', process: 'Discord', appPath: '/Applications/Discord.app', mode: 'block' },
    { id: 'long', kind: 'app', bundleId: 'com.example.long', process: 'A Very Long Program Name', appPath: '/Applications/Veee+ (beta).app/', mode: 'limit', perDayMinutes: 1 },
    { id: 'gone', kind: 'app', bundleId: 'com.not.installed', process: 'Nope', mode: 'block' },
  ] });
  h.start();
  h.running['com.apple.MobileSMS'] = true; h.step(); h.step(179);
  check('Messages open at 2:59', h.running['com.apple.MobileSMS']);
  h.step();
  check('Messages quit at 3:00', !h.running['com.apple.MobileSMS'] && h.cmds[0] === "/usr/bin/pkill -x 'Messages'");
  h.running['com.hnc.Discord'] = true; h.step();
  check('Discord app quit right away, found by its app folder', !h.running['com.hnc.Discord'] && h.cmds[1] === "/usr/bin/pkill -f '/Discord\\.app/Contents/MacOS/'");
  h.running['com.example.long'] = true; h.step(); h.step(60);
  check('an app with a long, odd name is quit at its limit', !h.running['com.example.long'] && h.cmds[2] === "/usr/bin/pkill -f '/Veee\\+ \\(beta\\)\\.app/Contents/MacOS/'");
  h.step(); h.ignoresQuit['com.hnc.Discord'] = true; h.running['com.hnc.Discord'] = true; const n = h.cmds.length; h.step(); h.step(29);
  check('asked to quit once while it is closing', h.cmds.length === n + 1 && h.running['com.hnc.Discord']);
  h.step(2);
  check('forced after 30 s', !h.running['com.hnc.Discord'] && h.cmds[h.cmds.length - 1] === "/usr/bin/pkill -KILL -f '/Discord\\.app/Contents/MacOS/'");
  while (h.used('Messages') < 1200) { h.step(); h.running['com.apple.MobileSMS'] = true; h.step(); h.step(180); }
  h.step(); h.running['com.apple.MobileSMS'] = true; h.step();
  check('Messages quit right away once its 20 min are used', !h.running['com.apple.MobileSMS'] && h.used('Messages') === 1200);
}

// ---- E. Focus mode started from the panel; status summary; check command ----
console.log('# E. focus mode, status, check');
{
  const h = make('2026-12-10T10:00:00-05:00');
  const cfg = DEFAULT(); h.setConfig(cfg);
  h.open('https://www.overleaf.com/project/1'); h.open('https://en.wikipedia.org/wiki/A'); h.open('https://www.amazon.com/');
  h.start(); h.step(3);
  check('status lists the sites open now', JSON.stringify(h.last.openHosts) === JSON.stringify(['en.wikipedia.org', 'www.amazon.com', 'www.overleaf.com']));
  check('status reports each rule (Amazon open, limited, 3 s used)', h.last.rules.Amazon.now === 'limit' && h.last.rules.Amazon.open && h.last.rules.Amazon.usedToday === 3000 && h.last.rules.Amazon.sitting === 3000 && h.last.rules.Instagram.now === 'block' && h.last.rules.Discord.now === 'block');
  cfg.focus = { endsAt: h.clock + 25 * MIN, allowed: ['overleaf.com', 'www.google.com', 'github.com/anthropics'] }; h.setConfig(cfg);
  h.open('https://github.com/anthropics/repo'); h.open('https://github.com/other'); h.open('https://docs.google.com/x'); h.open('https://www.google.com/search?q=1'); h.open('file:///Users/x/a.pdf');
  h.step();
  check('focus mode from the panel: only allowed sites stay', h.isOpen('overleaf') && h.isOpen('anthropics/repo') && h.isOpen('google.com/search') && !h.isOpen('wikipedia') && !h.isOpen('amazon') && !h.isOpen('github.com/other') && !h.isOpen('docs.google'));
  check('local files are left alone', h.isOpen('file:///') && h.last.focusOn === true);
  cfg.focus = null; h.setConfig(cfg); h.open('https://en.wikipedia.org/wiki/B'); h.step();
  check('ending focus mode early works', h.isOpen('wikipedia') && h.last.focusOn === false);
  const out = h.api.run(['check']);
  check('check command: ' + out, /^config ok: 14 rules \(8 blocked sites, 4 limited sites, 1 blocked apps, 1 limited apps\); focus mode off$/.test(out));
  check('test command', h.api.run(['test']) === 'script loads ok');
  const empty = make('2026-12-10T10:00:00-05:00');
  empty.disk[DIR + 'config.backup.json'] = JSON.stringify({ rules: [{ id: 'a', kind: 'site', sites: ['instagram.com'], mode: 'block' }] });
  empty.open('https://instagram.com/'); empty.start();
  check('with no settings file at startup the backup copy is used', !empty.isOpen('instagram') && empty.last.configOk === false);
  const p = h.api.parsePattern;
  check('addresses are tidied', JSON.stringify(p('https://WWW.Example.com:443/Path/?q=1#x')) === JSON.stringify({ host: 'www.example.com', path: '/path' }) && p('not a site') === null && p('localhost') === null && p('') === null);
  const n = h.api.normalizeConfig({ rules: [{ id: 'a b!', kind: 'site', sites: ['localhost', 'ok.com', 5], mode: 'weird' }, { id: 'a b!', sites: ['dup.com'] }, { kind: 'site', sites: ['noid.com'] }, null, { id: 'x', kind: 'app' }, { id: 'y', kind: 'site', sites: [] }] });
  check('bad rules are dropped, not guessed at', n.rules.length === 1 && n.rules[0].id === 'ab' && n.rules[0].sites.length === 1 && n.rules[0].mode === 'block');
}
done();
