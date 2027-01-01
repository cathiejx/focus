# focus!

A small background tool for macOS that closes distracting websites and apps,
with a control panel in the browser for choosing what is blocked and for how long.

It works across Safari, Chrome, Edge, Brave, Arc and Vivaldi at once, because
it watches the browsers from outside instead of living in one as an extension.

## What it does

For any website (or part of one, like `youtube.com/shorts`) or any app:

- **Block** it: closed as soon as it's opened, always or until a set time.
- **Time limit**: so many minutes per sitting, per day, or both. Daily time
  starts again at midnight. Several sites can share one daily allowance.
- **Get more time, the hard way**: 10 more minutes of use takes typing `DOOM`
  five times; switching a rule off until midnight takes typing `I AM THE DOOM`
  five times. There is a one-second wait between each, and pasting is off.
- **Focus mode**: for a set length of time, close every website except the
  ones you allow (by default the sites open when it starts, Claude and
  Google search).

Things are closed quietly. A "focus" notification can be turned on in the panel.

## Install

Requires macOS and Python 3 (for the control panel).

1. Double-click **Install focus.command** (or run `bash install.sh`).
2. When macOS asks whether "osascript" may control Safari or Chrome, click **Allow**.
3. Open the control panel: <http://localhost:47600>, or double-click
   **focus control panel.webloc**.

Both parts start again at every login. Running the installer again updates the
program and keeps your settings. `bash uninstall.sh` removes everything,
settings included.

## How it works

| File | What it is |
| --- | --- |
| `focus.js` | The engine. A JavaScript for Automation script that runs once a second: reads the open tabs of every running browser, checks which apps are running, and applies the rules. |
| `panel.py` | A tiny web server (Python standard library only) that serves the control panel on this Mac only and saves your choices. |
| `panel.html` | The control panel page. |
| `default-config.json` | The rules a fresh install starts with. Edit to taste before installing. |
| `install.sh`, `Install focus.command`, `uninstall.sh` | Set up or remove the two login items. The `.command` file also runs self-checks and writes `install-log.txt`. |

Installed files live in `~/Library/Application Support/focus!/`:

- `config.json` holds the rules. The panel writes it; the engine re-reads it
  every second, so changes apply at once. A bad or missing file leaves the last
  good rules in force.
- `usage.json` holds the minutes used today, saved every few seconds so
  restarts don't give time back.
- `status.json` is what the engine last saw (open sites, minutes used), for the panel.

The panel listens on `127.0.0.1` only, rejects requests that arrive under any
other host name, and accepts changes only with a code it hands to its own page.

Raising a limit, or turning a block into a limit, takes `I AM THE DOOM` five
times. Ending a limit entirely (removing a rule or one of its sites, turning it
off, clearing a limit or giving it an end time) takes `THE DOOM IS IRREVERSIBLE`
ten times with ten seconds between each. Making a rule stricter, or adding one,
takes no typing. `panel.py` does the counting and timing
and refuses a looser rule without it. The phrases and numbers are at the top of
that file.

### Rules in `config.json`

```json
{ "id": "Amazon", "name": "Amazon", "kind": "site", "sites": ["amazon.com"],
  "mode": "limit", "perSessionMinutes": 2, "perDayMinutes": 10 }
```

- `kind`: `site` (with `sites`) or `app` (with `bundleId` and `process` or `appPath`).
- `mode`: `block`, `limit` or `off`.
- A site pattern covers the site and its subdomains; add a path to cover only that part.
- `sittingPer: "site"` gives each site in a rule its own sitting timer while they share the daily minutes.
- `activeUntil` (a time in milliseconds) makes a rule temporary.
- `pass` is a temporary exception: `{ "kind": "open", "until": … }` or
  `{ "kind": "budget", "minutes": 10, "until": … }`. Budget minutes come on top of
  the rule's own limits, which apply again once they're used.

## Limits

- Firefox isn't covered: it doesn't let other programs see its tabs.
- A tab can stay open for up to about a second before it is closed.
- Focus mode covers websites, not apps.
- It is a self-control aid, not a lock: anyone using the Mac can edit
  `config.json` or uninstall it, and focus mode can be ended from the panel
  without typing anything.

## Tests

```sh
TZ=America/New_York node tests/engine.test.js   # the engine, with a simulated clock, browsers and apps
npm install playwright && node tests/panel.test.js   # the control panel, in a headless browser
```

## History

This began as a Chrome extension that closed YouTube Shorts, became a Mac
background script so it could cover every browser, and grew time limits, app
rules and focus mode before the rules moved out of the code and into the
control panel. The early commits are snapshots saved along the way.
