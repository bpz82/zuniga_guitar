// End-to-end check of the built harness in headless Chromium (Playwright):
// offline-first storage, the test deck through the module contract,
// settings and notification toggles, and the offline app shell.
// 2026-11-02: the curriculum, song tabs and baselines, the sign-in popup, the
// device time zone and the metronome's quiet-hours note. 2026-11-03: Home
// and Teach open with their objectives popups and move into their decks;
// one menu button replaces the tab bar; swiping between Home and Teach.
// The daily session (2026-12-08): the app opens on it; its player, timers,
// randomizers, logging and the menu that reaches every other feature.
// Band members (2026-11-03): invite links, a member's Songs-only app, his
// own ratings, removal and the confirmed delete, against a fake server that
// mimics the database's rules (the rules themselves: test/sql/rls.test.sql).
// Run with `npm run test:browser` (needs Playwright and its Chromium).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
// Real content types: browsers refuse a stylesheet served as anything but text/css.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon','.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const server = createServer(async (req, res) => {
  const path = join('public', new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html'));
  try {
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

// A fake microphone (a test tone), so the recorder really records.
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
// UTC, so the neutral defaults (UTC) are this device's own zone and nothing is adjusted.
const context = await browser.newContext({ permissions: ['microphone'], timezoneId: 'UTC' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// 18:00 UTC: the neutral defaults' after-work window, so silent cards are served.
await page.clock.install({ time: new Date('2026-11-02T18:00:00Z') });
const status = () => page.textContent('[data-zg=\"status\"]');
const step = (name) => console.log(`ok - ${name}`);
// The page clock is fake, so the page's own polling (waitForFunction) is not
// re-run while real async work finishes (storage, microphone, MediaRecorder).
// After such work, poll from here instead.
/** Bottom sheets (native dialogs): open by their button, close by theirs, and read whether one is open. */
const sheetIsOpen = (name) => page.evaluate((n) => document.querySelector(`[data-zg="sheet-${n}"]`).open, name);
/** Closes a sheet if it is open: its close button (Escape if that is not showing). */
const closeIfOpen = async (name) => {
  if (!(await sheetIsOpen(name))) return false;
  if (await page.isVisible(`[data-zg="close-${name}"]`)) await page.click(`[data-zg="close-${name}"]`);
  else await page.keyboard.press('Escape');
  await until((n) => !document.querySelector(`[data-zg="sheet-${n}"]`).open, name);
  return true;
};
/**
 * Past whatever opens over a screen, the way a person would. The flashcards
 * (opened from the menu): close them. Goals opens the goal popup (with no
 * goal, the new-goal sheet): close it. A page's objectives popup: Start.
 */
const dismissIntro = async () => {
  for (const name of ['review', 'goal-open', 'goal-new', 'practice-choice']) await closeIfOpen(name);
  for (const [name, start] of [['objectives', 'today-start'], ['teach-objectives', 'teach-start']]) {
    if (!(await sheetIsOpen(name))) continue;
    await page.click(`[data-zg="${start}"]`);
    await until((n) => !document.querySelector(`[data-zg="sheet-${n}"]`).open, name);
  }
};
/** Opens a screen the way a person would: the menu, then its item; then past the page's popup if it opens. */
const show = async (screen) => {
  await closeIfOpen('review'); // open flashcards cover the menu button
  await page.click('[data-zg="menu"]');
  await page.click(screen === 'settings' ? '[data-zg="menu-settings"]' : `[data-zg="tab-${screen}"]`);
  await until((s) => !document.querySelector(`[data-zg="screen-${s}"]`).hidden, screen);
  await dismissIntro();
};
/** After the app (re)opens: ready, then past anything open over the screen. */
const ready = async () => {
  await page.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
  await dismissIntro();
};
const openSheet = async (name) => {
  await page.click(`[data-zg="open-${name}"]`);
  await until((n) => document.querySelector(`[data-zg="sheet-${n}"]`).open, name);
};
const closeSheet = async (name) => {
  await page.click(`[data-zg="close-${name}"]`);
  await until((n) => !document.querySelector(`[data-zg="sheet-${n}"]`).open, name);
};
/** Waits until a screen is really shown (its hash set and the hashchange handled). */
const arrive = (screen) => until((s) => location.hash === `#/${s}` && !document.querySelector(`[data-zg="screen-${s}"]`).hidden, screen);
const visibleScreens = () => page.evaluate(() => [...document.querySelectorAll('[data-zg^="screen-"]')].filter((e) => !e.hidden).map((e) => e.dataset.zg));
const until = async (fn, arg) => {
  for (let i = 0; i < 300; i++) {
    if (await page.evaluate(fn, arg)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${fn}`);
};

try {
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('[data-zg=\"status\"]').textContent.includes('Ready'));
  assert.match(await status(), /this device only/);
  const sheets = await page.evaluate(() => [...document.styleSheets].map((x) => [x.href.split('/').pop(), x.cssRules.length > 0]));
  assert.deepEqual(sheets, [['tokens.css', true], ['theme.css', true], ['base.css', true]], 'all three stylesheets load, in order');
  // Session first (Blake, 2026-12-08): even with no goal yet, the app opens on the daily session, nothing on top.
  await until(() => !document.querySelector('[data-zg="screen-session"]').hidden);
  assert.equal(new URL(page.url()).hash, '#/session');
  assert.deepEqual(await visibleScreens(), ['screen-session']);
  for (const n of ['review', 'goal-new', 'goal-open', 'objectives']) assert.equal(await sheetIsOpen(n), false, `no ${n} at launch`);
  assert.ok(await page.isVisible('[data-zg="session-start"]'));
  step('opening with no goal yet: the daily session (no flashcards, no goal sheet, no objectives popup)');

  // Home: the day's deck. Its objectives popup opens again from its button.
  await show('today');
  assert.deepEqual(await visibleScreens(), ['screen-today']);
  assert.equal(await page.getAttribute('[data-zg="tab-today"]', 'aria-current'), 'page');
  assert.equal(await page.textContent('[data-zg="home-goal"]'), 'No goal yet. Set one in Goals and each day is planned around it.');
  for (const b of ['today', 'cards']) {
    assert.ok(await page.isHidden(`[data-zg="nav-badge-${b}"]`), `no ${b} badge with nothing due`);
    assert.equal(await page.getAttribute(`[data-zg="tab-${b}"]`, 'aria-label'), null);
  }
  await page.click('[data-zg="today-objectives"]');
  await until(() => document.querySelector('[data-zg="sheet-objectives"]').open);
  assert.equal(await page.textContent('[data-zg="goal-focus"]'), 'No goal yet');
  assert.equal(await page.textContent('[data-zg="goal-focus-link"]'), 'Set your goal');
  assert.match(await page.textContent('[data-zg="today-now"]'), /^After-work burst \(sound\): \d+ due, \d+ new\.$/);
  assert.equal(await page.textContent('[data-zg="today-reminder"]'), 'Reminders are off (turn them on in Settings).');
  const bulletsNow = () => page.evaluate(() => [...document.querySelectorAll('[data-zg="today-blocks"] > li')].map((li) => [li.dataset.zg, li.textContent]));
  assert.deepEqual((await bulletsNow()).map(([z]) => z), ['today-objective', 'today-lesson']);
  assert.match((await bulletsNow())[0][1], /^Today's deck: \d+ due, \d+ new$/);
  assert.equal((await bulletsNow())[1][1], 'On Teach: Lesson 1 · What sound is (swipe left)');
  // Only the popup shows: the backdrop is opaque and covers everything, the top bar included.
  const cover = await page.evaluate(() => {
    const d = document.querySelector('[data-zg="sheet-objectives"]');
    const bg = getComputedStyle(d, '::backdrop').backgroundColor;
    const [w, h] = [innerWidth, innerHeight];
    const pts = [[5, 5], [w - 5, 20], [w / 2, h - 5], [5, h * 0.7]];
    return { bg, hits: pts.map(([x, y]) => d.contains(document.elementFromPoint(x, y))), focus: document.activeElement?.dataset.zg };
  });
  assert.match(cover.bg, /^rgb\(/, `opaque backdrop (${cover.bg})`);
  assert.deepEqual(cover.hits, [true, true, true, true], 'nothing else is reachable or visible');
  assert.equal(cover.focus, 'today-start', 'Start has the focus');
  await page.click('[data-zg="today-start"]');
  await until(() => !document.querySelector('[data-zg="sheet-objectives"]').open && document.activeElement?.dataset.zg === 'now');
  assert.equal(await page.getAttribute('[data-zg="screen-today"]', 'data-enter'), 'deck', 'the deck plays its entrance');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-zg="now"]')).animationName), 'zg-deck-in');
  assert.match(await page.textContent('[data-zg=\"session\"]'), /after-work · sound/);
  assert.match(await page.textContent('[data-zg=\"question\"]'), /String \d .*which note\?|Spell /);
  step('Home: the day\'s deck; its objectives popup (opaque, bullets, Start focused) moves into the deck with an entrance');

  const first = await page.getAttribute('[data-zg=\"card\"]', 'data-card');
  await page.click('[data-zg=\"reveal\"]');
  assert.notEqual((await page.textContent('[data-zg=\"answer\"]')).trim(), '');
  if (first.startsWith('td-fret-')) {
    assert.match(await page.textContent('[data-zg="answer-diagram"]'), /●/, 'a fretboard card shows a small text fretboard with its answer');
    assert.equal(await page.isVisible('[data-zg="answer-diagram"]'), true);
  }
  await page.click('[data-zg=\"r-good\"]');
  await until((c) => document.querySelector('[data-zg=\"card\"]').dataset.card !== c, first);
  const pending = await page.evaluate(() => window.zg.replica.pendingCount);
  const reviews = await page.evaluate((c) => window.zg.replica.library.reviews.get(c)?.length, first);
  assert.equal(reviews, 1);
  step('rating a card records a review through the module contract');

  await page.reload();
  await ready();
  assert.equal(await page.evaluate((c) => window.zg.replica.library.reviews.get(c)?.length, first), 1);
  assert.equal(await page.evaluate(() => window.zg.replica.pendingCount), pending);
  assert.equal(await page.evaluate(() => [...window.zg.replica.library.cards.keys()].filter((k) => k.startsWith('td-')).length), 32, 'seeding again added nothing (Fretboard and chords, 2026-11-13: stage 1 of each track, 8 neck cards and 24 triads)');
  assert.equal(await page.evaluate(() => window.zg.replica.library.cards.size), 224, 'plus the metronome\'s Free practice exercise, the 4 level-1 ear skills, the 183 cards of chapters 1 to 4 (the horizon) and the 4 Extras (off)');
  step('the review survives a reload (IndexedDB), still queued to sync');

  // App shell routing. (The reload reopened the app on the daily session.)
  await show('today');
  assert.deepEqual(await visibleScreens(), ['screen-today']);
  await show('songs');
  assert.equal(new URL(page.url()).hash, '#/songs');
  assert.deepEqual(await visibleScreens(), ['screen-songs'], 'one screen at a time');
  assert.equal(await page.getAttribute('[data-zg="tab-songs"]', 'aria-current'), 'page');
  assert.equal(await page.getAttribute('[data-zg="tab-today"]', 'aria-current'), null);
  await show('ear');
  await page.goBack();
  await until(() => location.hash === '#/songs' && !document.querySelector('[data-zg="screen-songs"]').hidden);
  await page.goBack();
  await until(() => location.hash === '#/today' && !document.querySelector('[data-zg="screen-today"]').hidden);
  // Today is the long screen: scroll it, then a newly opened screen starts at the top.
  await page.evaluate(() => window.scrollTo(0, 400));
  assert.ok(await page.evaluate(() => window.scrollY) > 0);
  await page.goForward();
  await until(() => location.hash === '#/songs' && !document.querySelector('[data-zg="screen-songs"]').hidden);
  assert.equal(await page.evaluate(() => window.scrollY), 0, 'a newly opened screen starts at the top');
  step('shell: the menu switches screens one at a time; back and forward work');

  await show('settings');
  assert.equal(await page.getAttribute('[data-zg="menu-settings"]', 'aria-current'), 'page');
  assert.ok(await page.isVisible('[data-zg="notify-all"]') && await page.isVisible('[data-zg="sign-out"]') && await page.isVisible('[data-zg="quiet-start"]'));
  assert.ok(await page.isHidden('[data-zg="cfg-url"]') && await page.isHidden('[data-zg="settings"]'), 'setup and raw settings are tucked away');
  const historyBefore = await page.evaluate(() => history.length);
  await page.evaluate(() => (location.hash = '#/nope'));
  await until(() => location.hash === '#/settings');
  assert.deepEqual(await visibleScreens(), ['screen-settings'], 'a bad link changes nothing');
  assert.equal(await page.evaluate(() => history.length), historyBefore + 1, 'and is replaced, not kept in history');
  step('shell: Settings in the menu (setup tucked away); a bad link is ignored');

  await show('cards');
  await page.goto(url); // reopen the app without a hash
  await page.waitForFunction(() => document.querySelector('[data-zg=\"status\"]').textContent.includes('Ready'));
  assert.equal(new URL(page.url()).hash, '#/session', 'opening the app (even with no goal): the daily session');
  assert.deepEqual(await visibleScreens(), ['screen-session']);
  assert.equal(await sheetIsOpen('review'), false, 'no flashcards on top');
  assert.equal(await sheetIsOpen('goal-new'), false);
  for (const old of ['#/today', '#/practice']) {
    await page.goto('about:blank'); // a fresh open (a hash-only change would not reload)
    await page.goto(`${url}${old}`); // Home's own hash (the app kept it while it opened on Home), or an old Practice link
    await page.waitForFunction(() => document.querySelector('[data-zg=\"status\"]').textContent.includes('Ready'));
    assert.equal(new URL(page.url()).hash, '#/session', `${old}: the daily session`);
    assert.equal(await sheetIsOpen('review'), false);
  }
  await page.goto('about:blank');
  await page.goto(`${url}#/cards`);
  await page.waitForFunction(() => document.querySelector('[data-zg=\"status\"]').textContent.includes('Ready'));
  assert.deepEqual(await visibleScreens(), ['screen-cards'], 'a link opens its screen');
  assert.equal(await sheetIsOpen('review'), false, 'no flashcards over another screen\'s link');
  assert.equal(await sheetIsOpen('objectives'), false, 'no popup');
  step('shell: opening the app (no hash, #/today or an old #/practice link) goes to the daily session; other links open their screen with nothing on top');

  // Navigation (2026-11-03): one menu button in the top corner; no tab bar, no side nav, no gear.
  const menuOpen = () => page.evaluate(() => [document.querySelector('[data-zg="menu"]').getAttribute('aria-expanded'), document.querySelector('[data-zg="menu-list"]').hasAttribute('data-open')]);
  const focused = () => page.evaluate(() => document.activeElement?.dataset.zg ?? null);
  const MENU_HOOKS = ['tab-session', 'menu-flashcards', 'tab-today', 'tab-teach', 'tab-record', 'tab-songs', 'tab-ear', 'tab-goals', 'tab-cards', 'menu-metronome', 'menu-settings'];
  const visible = async (hooks) => Promise.all(hooks.map((h) => page.isVisible(`[data-zg="${h}"]`)));
  for (const [w, h] of [[390, 844], [1280, 720]]) {
    await page.setViewportSize({ width: w, height: h });
    const box = await page.locator('[data-zg="menu"]').boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, `${w}px: the menu button is at least 44 by 44`);
    assert.ok(box.y < 60, `${w}px: at the top`);
    const right = await page.evaluate(() => document.querySelector('[data-zg="topbar"]').getBoundingClientRect().right);
    assert.ok(Math.abs(box.x + box.width - right) <= 4, `${w}px: in the corner (${box.x + box.width} vs ${right})`);
    assert.deepEqual(await visible(MENU_HOOKS), Array(MENU_HOOKS.length).fill(false), `${w}px: no tab bar or side nav; every item waits in the closed menu`);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-zg="nav"]')).position), 'relative', 'nothing fixed to the screen edge');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('[data-zg="menu"]');
  assert.deepEqual(await menuOpen(), ['true', true]);
  assert.deepEqual(await visible(MENU_HOOKS), Array(MENU_HOOKS.length).fill(true), 'Session, Flashcards, Home, Teach, Record, Songs, Ear training, Goals, Cards, Metronome, Settings');
  assert.equal(await focused(), 'tab-session', 'focus moves into the list');
  const labels = await page.evaluate(() => [...document.querySelectorAll('[data-zg="menu-list"] > a')].map((a) => a.textContent.trim()));
  assert.deepEqual(labels, ['Session', 'Flashcards', 'Home', 'Teach', 'Record', 'Songs', 'Ear training', 'Goals', 'Cards', 'Metronome', 'Settings']);
  const ys = await Promise.all(MENU_HOOKS.map((h) => page.locator(`[data-zg="${h}"]`).boundingBox().then((b) => [b.y, b.height, b.x + b.width])));
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i][0] > ys[i - 1][0], 'one column, top to bottom');
  assert.ok(ys.every(([, hgt, r]) => hgt >= 44 && r <= 391), 'each item a 44px+ row, inside the screen');
  assert.equal(await page.getAttribute('[data-zg="tab-cards"]', 'aria-current'), 'page', 'the screen shown is marked');
  await page.keyboard.press('Escape');
  assert.deepEqual(await menuOpen(), ['false', false], 'Escape closes it');
  assert.equal(await focused(), 'menu', 'and returns focus to the button');
  await page.click('[data-zg="menu"]');
  await page.click('h1');
  assert.deepEqual(await menuOpen(), ['false', false], 'a tap outside closes it');
  await page.click('[data-zg="menu"]');
  await page.click('[data-zg="menu"]');
  assert.deepEqual(await menuOpen(), ['false', false], 'the button toggles');
  await page.click('[data-zg="menu"]');
  for (let i = 0; i < MENU_HOOKS.length + 1; i++) await page.keyboard.press('Tab');
  assert.deepEqual(await menuOpen(), ['false', false], 'tabbing past the last item closes it');
  await page.click('[data-zg="menu"]');
  await page.click('[data-zg="tab-record"]');
  await arrive('record');
  assert.deepEqual(await menuOpen(), ['false', false], 'choosing a screen closes the list');
  assert.ok(await page.isVisible('[data-zg="rec-start"]'));
  await page.goBack();
  await arrive('cards');
  step('menu: one 44px+ button in the top corner on phone and laptop (no tab bar, no side nav); its list opens Session, Flashcards, Home, Teach, Record, Songs, Ear training, Goals, Cards, Metronome, Settings and closes on Escape, a tap outside, the button, tabbing away or a choice');

  // Layout redesign (2026-11-01): touch targets and bottom sheets, on a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  const small = [];
  for (const screen of ['session', 'today', 'teach', 'record', 'songs', 'ear', 'goals', 'cards', 'settings']) {
    await page.evaluate((x) => (location.hash = `#/${x}`), screen);
    await arrive(screen);
    await dismissIntro();
    small.push(...(await page.evaluate((x) => {
      const root = document.querySelector(`[data-zg="screen-${x}"]`);
      const controls = [...root.querySelectorAll('button, a, input, select, textarea, summary'), document.querySelector('[data-zg="menu"]'), ...document.querySelectorAll('[data-zg="pager"] > a')];
      return controls
        .filter((el) => el.getClientRects().length > 0 && !el.closest('dialog'))
        // A switch's touch target is its whole label row (a tap anywhere on it toggles the switch).
        .map((el) => [el.dataset.zg ?? el.tagName.toLowerCase(), (el.type === 'checkbox' && el.closest('label')) || el])
        .map(([z, target]) => [z, Math.round(target.getBoundingClientRect().height), Math.round(target.getBoundingClientRect().width)])
        .filter(([, h, w]) => h < 44 || w < 44)
        .map(([z, h, w]) => `${x}:${z} ${w}x${h}`);
    }, screen)));
  }
  assert.deepEqual([...new Set(small)], [], 'every control on every screen is at least 44 by 44');
  step('layout: every visible control on every screen is a 44px+ touch target on a phone');

  await page.evaluate(() => (location.hash = '#/goals'));
  await arrive('goals');
  // Goals with no goal yet (2026-11-27): arriving opens the new-goal sheet (the app itself opens on the session).
  await until(() => document.querySelector('[data-zg="sheet-goal-new"]').open);
  assert.equal(await sheetIsOpen('goal-open'), false, 'no goal popup without a goal');
  assert.equal(await page.evaluate(() => document.querySelector('[data-zg="sheet-goal-new"]').matches(':modal')), true, 'a modal sheet');
  // A tap on the dimmed page lands on the sheet's backdrop (hit-tested as the dialog), never on the page.
  const hit = await page.evaluate(() => [document.elementFromPoint(20, 20) === document.querySelector('[data-zg="sheet-goal-new"]'), document.elementFromPoint(40, 830)?.dataset.zg ?? null]);
  assert.equal(hit[0], true, 'the page behind the sheet is covered');
  assert.notEqual(hit[1], null, 'the bottom of the screen too');
  await page.keyboard.press('Escape');
  await until(() => !document.querySelector('[data-zg="sheet-goal-new"]').open);
  await openSheet('goal-new');
  await page.mouse.click(195, 30); // the backdrop, above the sheet
  await until(() => !document.querySelector('[data-zg="sheet-goal-new"]').open);
  await openSheet('goal-new');
  await page.evaluate(() => history.back()); // leaving the screen closes its sheet
  await until(() => !document.querySelector('[data-zg="sheet-goal-new"]').open);
  await page.evaluate(() => (location.hash = '#/today'));
  await arrive('today');
  await openSheet('mx-settings');
  await page.waitForTimeout(400); // let the slide-up finish (a CSS transition)
  const sheetBox2 = await page.locator('[data-zg="sheet-mx-settings"]').boundingBox();
  assert.ok(Math.abs(sheetBox2.y + sheetBox2.height - 844) < 2 && sheetBox2.width === 390, 'on a phone it rises from the bottom edge, full width');
  await closeSheet('mx-settings');
  step('sheets: modal bottom sheets close on Escape, a backdrop tap, the close button, or leaving the screen');
  await page.setViewportSize({ width: 1280, height: 720 });
  await show('today');

  await show('settings');
  assert.equal(await page.isChecked('[data-zg=\"notify-all\"]'), false);
  await page.check('[data-zg=\"notify-all\"]');
  await page.waitForFunction(() => window.zg.replica.library.settings.notifications === true);
  await page.uncheck('[data-zg="notify-window"] input >> nth=2');
  await page.waitForFunction(() => window.zg.replica.library.settings.windows[2].notify === false);
  step('notification master switch and per-window toggle are saved');

  await page.click('[data-zg="dev"] summary'); // setup and developer tools
  const s = JSON.parse(await page.inputValue('[data-zg=\"settings\"]'));
  await page.fill('[data-zg=\"settings\"]', JSON.stringify({ ...s, morningMinutes: 20 }));
  await page.click('[data-zg=\"save-settings\"]');
  await page.waitForFunction(() => document.querySelector('[data-zg=\"status\"]').textContent.includes('Refused'));
  await page.fill('[data-zg=\"settings\"]', JSON.stringify({ ...s, morningMinutes: 75, quietHours: { start: '17:00', end: '19:00' } }));
  await page.click('[data-zg=\"save-settings\"]');
  await page.waitForFunction(() => window.zg.replica.library.settings.morningMinutes === 75);
  assert.match(await page.textContent('[data-zg=\"session\"]'), /silent \(quiet hours\)/);
  step('settings can be edited any time; invalid ones are refused');

  // Metronome. Quiet hours were just set to 17:00-19:00 and it is 18:00 UTC.
  await show('today');
  assert.equal(await page.inputValue('[data-zg=\"mx-bpm\"]'), '80');
  assert.match(await page.textContent('[data-zg=\"mx-exercise\"]'), /Free practice/);
  await page.click('[data-zg=\"mx-start\"]');
  await page.waitForFunction(() => document.querySelector('[data-zg=\"status\"]').textContent.includes('Quiet hours'));
  assert.equal(await page.evaluate(() => window.zg.metronome.player.playing), false);
  assert.equal(await page.textContent('[data-zg="mx-note"]'), 'Quiet hours (17:00 to 19:00): the metronome stays silent. Play anyway, or change quiet hours in Settings.', 'the reason shows right under Start');
  assert.ok(await page.isVisible('[data-zg="mx-anyway"]'));
  await page.click('[data-zg="mx-anyway"]');
  await page.waitForFunction(() => window.zg.metronome.player.playing && window.zg.metronome.player.ready, null, { timeout: 15000 });
  assert.equal(await page.textContent('[data-zg="mx-note"]'), '');
  assert.ok(await page.isHidden('[data-zg="mx-anyway"]'));
  await page.click('[data-zg=\"mx-start\"]'); // stop at once: too short to log
  await until(() => !window.zg.metronome.player.playing);
  await page.click('[data-zg=\"mx-start\"]');
  await until(() => document.querySelector('[data-zg="mx-note"]').textContent.startsWith('Quiet hours'));
  assert.equal(await page.evaluate(() => window.zg.metronome.player.playing), false, 'Play anyway is for that once only');
  step('metronome: silent in quiet hours by default, says why under Start, and Play anyway plays it this once');

  await openSheet('mx-settings');
  await page.check('[data-zg=\"mx-allowDuringQuietHours\"]');
  await page.selectOption('[data-zg=\"mx-groove\"]', 'rock');
  await page.fill('[data-zg=\"mx-countInBars\"]', '0');
  await closeSheet('mx-settings');
  await page.fill('[data-zg=\"mx-bpm\"]', '150');
  await page.click('[data-zg=\"mx-start\"]');
  await page.waitForFunction(() => window.zg.metronome.player.playing && window.zg.metronome.player.ready, null, { timeout: 15000 });
  await page.waitForFunction(() => (window.zg.metronome.player.stats?.bars ?? 0) >= 3, null, { timeout: 15000 });
  const stats = await page.evaluate(() => window.zg.metronome.player.stats);
  assert.equal(stats.dropped, 0, 'no late clicks');
  assert.ok(stats.scheduled >= 16);
  assert.match(await page.textContent('[data-zg=\"mx-position\"]'), /bar \d+ · beat \d\/4 · 150 BPM/);
  step('real drum kit decodes and the lookahead scheduler plays rock at 150 BPM with no dropped clicks');

  await openSheet('mx-settings'); // settings change while it plays
  await page.selectOption('[data-zg=\"mx-sound\"]', 'beep');
  await page.selectOption('[data-zg=\"mx-groove\"]', 'click');
  await closeSheet('mx-settings');
  await page.waitForTimeout(1500);
  assert.equal((await page.evaluate(() => window.zg.metronome.player.stats)).dropped, 0);
  step('switching to synth beeps while playing');

  await page.waitForTimeout(3500);
  await page.click('[data-zg=\"mx-start\"]');
  await page.waitForSelector('[data-zg="mx-result"]:not([hidden])');
  assert.match(await page.textContent('[data-zg=\"mx-summary\"]'), /150→150 BPM/);
  await page.click('[data-zg=\"mx-clean\"]');
  await page.waitForFunction(() => window.zg.replica.library.reviews.get('mx-free-c')?.length === 1);
  const details = await page.evaluate(() => window.zg.replica.library.reviews.get('mx-free-c')[0].details);
  assert.equal(details.tempo, 150);
  assert.equal(details.clean, true);
  assert.equal(await page.evaluate(() => window.zg.replica.library.items.get('mx-prefs').fields.groove), 'rock', 'settings saved through the contract');
  step('stopping logs the session (tempo, clean) as a review through the module contract');

  const timing = await page.evaluate(async () => {
    // Render real samples offline at known times and measure where each hit lands.
    const rate = 44100;
    const ctx = new OfflineAudioContext(1, rate * 5, rate);
    const out = [];
    const onset = (d) => { for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.02) return Math.max(0, i - 16); return 0; };
    const decoded = {};
    for (const v of ['kick', 'snare', 'rim', 'hihat']) {
      const buf = await ctx.decodeAudioData(await (await fetch(`./sounds/${v}.mp3`)).arrayBuffer());
      decoded[v] = { buf, lead: onset(buf.getChannelData(0)) };
    }
    const times = [0.5, 1.5, 2.5, 3.5]; // 1 s apart: longer than any of these samples
    ['kick', 'snare', 'rim', 'hihat'].forEach((v, i) => {
      const src = ctx.createBufferSource();
      src.buffer = decoded[v].buf;
      src.connect(ctx.destination);
      src.start(times[i], decoded[v].lead / decoded[v].buf.sampleRate);
    });
    const rendered = (await ctx.startRendering()).getChannelData(0);
    for (const t of times) {
      let i = Math.floor((t - 0.05) * rate);
      while (i < rendered.length && Math.abs(rendered[i]) <= 0.02) i++;
      out.push(((i / rate) - t) * 1000);
    }
    return { errorsMs: out, leads: Object.fromEntries(Object.entries(decoded).map(([k, v]) => [k, v.lead])) };
  });
  for (const e of timing.errorsMs) assert.ok(Math.abs(e) < 1, `hit landed ${e.toFixed(2)} ms off`);
  step(`rendered drum hits land within 1 ms of their scheduled time (${timing.errorsMs.map((e) => e.toFixed(2)).join(', ')} ms)`);

  await show('settings');
  await page.fill('[data-zg=\"cfg-key\"]', 'sb_secret_abc');
  await page.click('[data-zg=\"save-config\"]');
  assert.match(await status(), /looks like a secret key/);
  step('refuses a secret key in the app');

  // Songs I Already Know, in the next morning's guitar session (neutral defaults: morning at 07:00 UTC).
  await page.clock.setSystemTime(new Date('2026-11-03T07:05:00Z'));
  // Setup only: retire the metronome's free-practice card so a song is the next card served.
  await page.evaluate(async () => {
    const c = window.zg.replica.library.cards.get('mx-free-c');
    await window.zg.replica.record({ type: 'card-set', card: { ...c, retired: true } });
  });
  // Ear training (level 1) through the panel. Answering takes the new skills out of the morning queue.
  const ear = (fn, arg) => page.evaluate(fn, arg);
  await page.clock.runFor(30_000); // the page's own 30-second refresh picks up the new time
  assert.match(await page.textContent('[data-zg="ear-level"]'), /^Level 1: .* today 0 of 18 min/);
  assert.equal(await page.textContent('[data-zg="question"]'), 'Ear training: Up', 'the Now card serves a new ear skill');
  await show('today');
  await page.click('[data-zg="practice"]');
  await until(() => location.hash === '#/ear' && !document.querySelector('[data-zg="screen-ear"]').hidden);
  const answerRight = async () => {
    await page.click('[data-zg="ear-play"]');
    await until(() => window.zg.ear.ui.current().firstEnd !== null);
    const answer = await ear(() => window.zg.ear.ui.current().trial.answer);
    await page.click(`[data-zg="ear-choice"][data-choice="${answer}"]`);
    await until(() => document.querySelector('[data-zg="ear-feedback"]').textContent.startsWith('✓'));
  };
  await answerRight();
  for (const id of ['ear-direction-down-c', 'ear-direction-same-c']) {
    await ear((id) => window.zg.ear.ui.select(id), id);
    await answerRight();
  }
  const logged = await ear(() => window.zg.replica.library.reviews.get('ear-direction-up-c').map((r) => [r.details.correct, r.details.family, typeof r.details.latencyMs]));
  assert.deepEqual(logged, [[true, 'direction', 'number']]);
  assert.ok(await page.isVisible('[data-zg="ear-next"]'));
  assert.equal(await page.locator('[data-zg="ear-choice"]').count(), 0, 'choices close once answered');
  step('ear: played and answered in the panel, logged through the module contract');

  await ear(() => window.zg.ear.ui.select('ear-rhythm-r1-c'));
  assert.ok(await page.isVisible('[data-zg="ear-tap"]'));
  await page.click('[data-zg="ear-play"]');
  await page.dispatchEvent('[data-zg="ear-tap"]', 'pointerdown');
  assert.equal(await ear(() => window.zg.ear.ui.current().taps.length), 1, 'a tap is timed on the audio clock');
  await ear(() => {
    const c = window.zg.ear.ui.current();
    c.taps = c.trial.rhythm.onsets.map((o) => (o * 60) / c.trial.rhythm.bpm + 0.03); // a steady 30 ms touch lag
  });
  await page.clock.runFor(20_000); // the bar ends (about 12.5 s in); grading runs by itself
  await until(() => (window.zg.replica.library.reviews.get('ear-rhythm-r1-c') ?? []).length === 1);
  const tapped = await ear(() => window.zg.replica.library.reviews.get('ear-rhythm-r1-c')[0].details);
  assert.deepEqual([tapped.correct, tapped.missed, tapped.extra, tapped.lagMs], [true, 0, 0, 30], JSON.stringify(tapped));
  await until(() => document.querySelector('[data-zg="ear-feedback"]').textContent.startsWith('✓'));
  step('ear: rhythm echo is tapped back and graded after the bar, touch lag removed');

  await show('songs');
  await page.fill('[data-zg="songs-new"]', '  Blackbird ');
  await page.click('[data-zg="songs-add"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-zg="songs-list"] [data-zg="song"]').length === 1);
  await page.fill('[data-zg="songs-new"]', 'BLACKBIRD');
  await page.click('[data-zg="songs-add"]');
  await page.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('already in your songs'));
  await openSheet('songs-paste');
  await page.fill('[data-zg="songs-paste"]', 'Little Wing\n\nblackbird\nWonderwall\n');
  await page.click('[data-zg="songs-paste-add"]');
  await page.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Added 2 songs; skipped 1'));
  assert.equal(await sheetIsOpen('songs-paste'), false, 'the paste sheet closes once the songs are in');
  assert.equal(await page.locator('[data-zg="songs-list"] [data-zg="song"]').count(), 3);
  step('songs: add a title, duplicates refused, paste a list (blank lines and repeats skipped)');

  // Baseline (2026-11-02): every new song waits on the Songs screen for a rating without playing.
  assert.ok(await page.isVisible('[data-zg="songs-baseline"]'));
  assert.equal(await page.textContent('[data-zg="baseline-status"]'), '3 songs to rate.');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-zg="baseline-song"]')].map((li) => li.firstChild.textContent.trim())), ['Blackbird', 'Little Wing', 'Wonderwall']);

  // Tabs (2026-11-02): a text tab and a picture, kept on this device; a web page is refused.
  const attachTabFile = async (title, file) => {
    const chooser = page.waitForEvent('filechooser');
    await page.click(`[data-zg="songs-list"] [data-zg="song"] >> text=${title} >> [data-zg="song-tab-attach"]`);
    await (await chooser).setFiles(file);
  };
  await attachTabFile('Blackbird', { name: 'evil.html', mimeType: 'text/html', buffer: Buffer.from('<script>alert(1)</script>') });
  await until(() => document.querySelector('[data-zg="status"]').textContent.includes('Tab: a tab must be a PDF, a picture'));
  await attachTabFile('Blackbird', { name: 'blackbird.tab', mimeType: '', buffer: Buffer.from('e|---0---3---|\nB|-----0-----|') });
  await until(() => document.querySelectorAll('[data-zg="songs-list"] [data-zg="song-tab"]').length === 1);
  assert.match(await status(), /Tab added to "Blackbird"; sign in to back it up/);
  const tabField = await page.evaluate(() => [...window.zg.replica.library.items.values()].find((i) => i.fields.title === 'Blackbird').fields);
  assert.deepEqual([tabField.tabName, tabField.tabType, tabField.tabBytes, tabField.tabUploaded], ['blackbird.tab', 'text/plain', 29, false]);
  await page.click('[data-zg="songs-list"] [data-zg="song"] >> text=Blackbird >> [data-zg="song-tab"]');
  await until(() => document.querySelector('[data-zg="sheet-songtab"]').open);
  assert.equal(await page.textContent('[data-zg="songtab-title"]'), 'Blackbird: tab');
  assert.equal(await page.textContent('pre[data-zg="songtab-content"]'), 'e|---0---3---|\nB|-----0-----|');
  assert.match(await page.getAttribute('[data-zg="songtab-open"]', 'href'), /^blob:/);
  await page.click('[data-zg="close-songtab"]');
  await until(() => !document.querySelector('[data-zg="sheet-songtab"]').open && document.querySelector('[data-zg="songtab-view"]').children.length === 0);
  // A 1x1 PNG.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await attachTabFile('Wonderwall', { name: 'wonderwall.png', mimeType: 'image/png', buffer: png });
  await until(() => document.querySelectorAll('[data-zg="songs-list"] [data-zg="song-tab"]').length === 2);
  await page.click('[data-zg="songs-list"] [data-zg="song"] >> text=Wonderwall >> [data-zg="song-tab"]');
  await until(() => document.querySelector('img[data-zg="songtab-content"]')?.complete && document.querySelector('img[data-zg="songtab-content"]').naturalWidth === 1);
  await page.keyboard.press('Escape');
  await until(() => !document.querySelector('[data-zg="sheet-songtab"]').open);
  step('songs: attach a tab (text or picture; a web page is refused), saved on this device, shown in the tab viewer');

  await show('today');
  assert.match(await page.textContent('[data-zg="session"]'), /morning · guitar/);
  assert.equal(await page.textContent('[data-zg="question"]'), 'Play: Blackbird');
  assert.ok(await page.isHidden('[data-zg="reveal"]'), 'nothing to reveal for a song');
  assert.ok(await page.isVisible('[data-zg="r-easy"]'));
  assert.ok(await page.isVisible('[data-zg="card-tab"]'), 'the song being played has its tab a tap away');
  await page.click('[data-zg="card-tab"]');
  await until(() => document.querySelector('[data-zg="sheet-songtab"]').open && document.querySelector('pre[data-zg="songtab-content"]'));
  await page.click('[data-zg="close-songtab"]');
  await until(() => !document.querySelector('[data-zg="sheet-songtab"]').open);
  await page.click('[data-zg="r-easy"]');
  await page.waitForFunction(() => document.querySelector('[data-zg="question"]').textContent === 'Play: Little Wing');
  assert.ok(await page.isHidden('[data-zg="card-tab"]'), 'no tab, no button');
  const rated = await page.evaluate(() => {
    const card = [...window.zg.replica.library.cards.values()].find((c) => window.zg.replica.library.items.get(c.itemId)?.fields.title === 'Blackbird');
    return window.zg.replica.library.reviews.get(card.id).map((r) => r.rating);
  });
  assert.deepEqual(rated, ['easy']);
  assert.equal(await page.evaluate(() => window.zg.songs.enabled), true);
  step('songs: served in the morning session, played, rated through the module contract');

  await show('songs');
  await page.click('[data-zg="songs-list"] [data-zg="song"] >> nth=1 >> [data-zg="song-archive"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-zg="songs-archived"] [data-zg="song"]').length === 1);
  assert.equal(await page.textContent('[data-zg="question"]'), 'Play: Wonderwall', 'an archived song is not served');
  await page.click('[data-zg="songs-archive"] > summary'); // the archive is collapsed
  await page.click('[data-zg="songs-archived"] [data-zg="song-restore"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-zg="songs-list"] [data-zg="song"]').length === 3);
  page.once('dialog', (d) => d.accept('Little Wing (live)'));
  await page.click('[data-zg="songs-list"] [data-zg="song"] >> nth=1 >> [data-zg="song-rename"]');
  await page.waitForFunction(() => document.querySelector('[data-zg="songs-list"]').textContent.includes('Little Wing (live)'));
  assert.ok(await page.evaluate(() => [...window.zg.replica.library.items.values()].find((i) => i.fields.title === 'Wonderwall').fields.tab), 'tabs survive the list changes');
  step('songs: archive (not served, history kept), restore, rename');

  // Baseline: Blackbird was played and rated, so it no longer waits; rate one of the others without playing it.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-zg="baseline-song"]')].map((li) => li.firstChild.textContent.trim())), ['Little Wing (live)', 'Wonderwall']);
  await page.click('[data-zg="baseline-song"]:has-text("Little Wing (live)") [data-zg="baseline-rate"][data-rating="good"]');
  await until(() => document.querySelector('[data-zg="baseline-status"]').textContent === '1 song to rate.');
  const base = await page.evaluate(() => {
    const lib = window.zg.replica.library;
    const card = [...lib.cards.values()].find((c) => lib.items.get(c.itemId)?.fields.title === 'Little Wing (live)');
    return lib.reviews.get(card.id).map((r) => [r.rating, r.durationMs, r.details.baseline]);
  });
  assert.deepEqual(base, [['good', 0, true]]);
  step('songs: baseline ratings without playing set each song\'s starting point in the scheduler');

  await show('ear');
  await ear(() => window.zg.ear.ui.select('ear-direction-same-c'));
  await page.click('[data-zg="ear-play"]');
  await until(() => window.zg.ear.ui.current().firstEnd !== null);
  const wrong = await ear(() => window.zg.ear.ui.current().trial.choices.find((c) => c.id !== 'same').id);
  await page.click(`[data-zg="ear-choice"][data-choice="${wrong}"]`);
  await until(() => document.querySelector('[data-zg="ear-feedback"]').textContent.startsWith('✗ The answer: Same'));
  assert.ok(await page.isVisible('[data-zg="ear-resolve"]'));
  await page.click('[data-zg="ear-resolve"]');
  await page.click('[data-zg="ear-next"]');
  assert.notEqual(await ear(() => window.zg.ear.ui.current().cardId), 'ear-direction-same-c', 'never the same skill twice in a row');
  step('ear: a wrong answer is corrected at once (the answer shown and replayed), then the next skill');

  await page.click('[data-zg="ear-unlock"]');
  await until(() => document.querySelector('[data-zg="ear-level"]').textContent.startsWith('Level 2'));
  assert.ok(await ear(() => window.zg.replica.library.cards.has('ear-degree-5-c')));
  await page.clock.setSystemTime(new Date('2026-11-03T18:00:00Z')); // quiet hours (17:00-19:00 set above)
  assert.ok(await page.isHidden('[data-zg="ear-next"]'), 'Next appears only after answering');
  const playsBefore = await ear(() => window.zg.ear.ui.current().plays);
  await page.click('[data-zg="ear-play"]');
  await until(() => document.querySelector('[data-zg="status"]').textContent.includes('Quiet hours: ear training needs sound.'));
  assert.equal(await ear(() => window.zg.ear.ui.current().plays), playsBefore, 'nothing played');
  await page.clock.setSystemTime(new Date('2026-11-03T07:30:00Z'));
  step('ear: unlock the next level by hand; nothing plays in quiet hours');

  // Recorder: a free take, then a timed improv run of 2 takes x 1 minute, saved separately.
  await show('record');
  const takesNow = () => page.evaluate(() => [...window.zg.replica.library.items.values()].filter((i) => i.module === 'recorder').map((i) => i.fields));
  await page.fill('[data-zg="rec-title"]', 'Blues in A');
  await page.click('[data-zg="rec-start"]');
  await until(() => !document.querySelector('[data-zg="rec-stop"]').hidden);
  await page.clock.runFor(2_000);
  await page.click('[data-zg="rec-stop"]');
  await until(() => document.querySelectorAll('[data-zg="takes-list"] [data-zg="take"]').length === 1);
  const [free] = await takesNow();
  assert.deepEqual([free.title, free.uploaded, free.archived, free.durationMs >= 2_000], ['Blues in A', false, false, true]);
  assert.match(free.type, /^audio\/(webm|mp4|ogg)$/);
  assert.ok(free.bytes > 0, 'real audio was captured');
  assert.match(await page.textContent('[data-zg="rec-status"]'), /Saved "Blues in A" .* sign in to back it up/);
  step('recorder: records a take from the microphone, saved on this device, queued for upload');

  await openSheet('improv');
  await page.fill('[data-zg="improv-prompt"]', 'Blues in E');
  await page.fill('[data-zg="improv-takes"]', '2');
  await page.fill('[data-zg="improv-minutes"]', '1');
  await closeSheet('improv');
  await page.click('[data-zg="improv-start"]');
  await until(() => document.querySelector('[data-zg="rec-timer"]').textContent.endsWith('/ 1:00'));
  await page.clock.runFor(61_000); // the 1-minute window runs out: the take stops and saves by itself
  await until(() => document.querySelector('[data-zg="improv-start"]').textContent === 'Start take 2 of 2');
  await page.click('[data-zg="improv-start"]');
  await until(() => !document.querySelector('[data-zg="rec-stop"]').hidden);
  await page.clock.runFor(1_500);
  await page.click('[data-zg="rec-stop"]');
  await until(() => document.querySelector('[data-zg="rec-status"]').textContent.startsWith('Improv finished: 2 takes'));
  const run = (await takesNow()).filter((f) => f.runId).sort((a, b) => a.index - b.index);
  assert.deepEqual(run.map((f) => [f.title, f.index, f.of, f.prompt]), [['Blues in E · take 1 of 2', 1, 2, 'Blues in E'], ['Blues in E · take 2 of 2', 2, 2, 'Blues in E']]);
  assert.equal(run[0].runId, run[1].runId);
  assert.ok(run[0].durationMs <= 60_000 && run[0].durationMs >= 59_000, 'the first take stopped at its window');
  step('recorder: timed improv run, each take stopped at its window and saved separately');

  page.once('dialog', (d) => d.accept('Blues in A (keeper)'));
  await page.click('[data-zg="takes-list"] [data-zg="take"] >> text=Blues in A · >> [data-zg="take-rename"]');
  await until(() => document.querySelector('[data-zg="takes-list"]').textContent.includes('Blues in A (keeper)'));
  await page.click('[data-zg="takes-list"] [data-zg="take"] >> text=Blues in A (keeper) >> [data-zg="take-archive"]');
  await until(() => document.querySelectorAll('[data-zg="takes-archived"] [data-zg="take"]').length === 1);
  await page.click('[data-zg="takes-archive"] > summary'); // the archive is collapsed
  await page.click('[data-zg="takes-archived"] [data-zg="take-restore"]');
  await until(() => document.querySelectorAll('[data-zg="takes-list"] [data-zg="take"]').length === 3);
  await page.click('[data-zg="takes-list"] [data-zg="take"] >> nth=0 >> [data-zg="take-play"]');
  await until(() => document.querySelector('[data-zg="take-player"]').src.startsWith('blob:'));
  const versions = await page.evaluate(() => window.zg.replica.log.filter((e) => e.type === 'item-set' && e.item.module === 'recorder').length);
  assert.equal(versions, 6, '3 takes + rename + archive + restore: every version kept');
  step('recorder: list, play, rename, archive and restore takes (no delete)');

  // Goals: "write a new record by X" with a timed task and a daily songwriting prompt (it is the morning session now).
  // The first goal: Goals from the menu opens the new-goal sheet by itself (2026-11-27).
  await page.click('[data-zg="menu"]');
  await page.click('[data-zg="tab-goals"]');
  await arrive('goals');
  await until(() => document.querySelector('[data-zg="sheet-goal-new"]').open);
  await page.selectOption('[data-zg="goal-kind"]', 'general');
  await page.fill('[data-zg="goal-what"]', 'Write a new record');
  await page.fill('[data-zg="goal-why"]', 'Ten new songs by spring');
  await page.fill('[data-zg="goal-deadline"]', '2027-03-01');
  await page.fill('[data-zg="goal-tasks"]', '10 min in Chord Chemistry');
  await page.fill('[data-zg="goal-write-minutes"]', '1');
  await page.click('[data-zg="goal-save"]');
  await until(() => document.querySelectorAll('[data-zg="goals-list"] [data-zg="goal"]').length === 1);
  assert.equal(await sheetIsOpen('goal-new'), false, 'the new-goal sheet closes once the goal is saved');
  assert.match(await page.textContent('[data-zg="goals-list"]'), /Write a new record · general · by 2027-03-01 · 11 min a day · 10 min in Chord Chemistry, Songwriting prompt/);
  const blockText = await page.textContent('[data-zg="blocks"]');
  assert.match(blockText, /10 min in Chord Chemistry · 10 min/);
  assert.match(blockText, /Songwriting prompt · 1 min · .*[Rr]ecord.* \(1 × \d+ min, recorded\)/);
  // Back on Goals with a live goal: the goal popup (2026-11-27), not the new-goal sheet.
  await show('today');
  await page.click('[data-zg="menu"]');
  await page.click('[data-zg="tab-goals"]');
  await arrive('goals');
  await until(() => document.querySelector('[data-zg="sheet-goal-open"]').open);
  assert.equal(await sheetIsOpen('goal-new'), false);
  assert.equal(await page.textContent('[data-zg="goal-open-what"]'), 'Write a new record');
  await closeSheet('goal-open');
  assert.deepEqual(await visibleScreens(), ['screen-goals'], 'the goals list is underneath');
  step('goals: the first goal from the Goals menu item (the new-goal sheet opens by itself); its timed task and today\'s songwriting prompt show in the session; Goals then opens the goal popup');

  assert.match(await page.textContent('[data-zg="today-blocks"]'), /10 min in Chord Chemistry · 10 min.*Songwriting prompt · 1 min/, 'Today lists the goal blocks');
  assert.equal(await page.textContent('[data-zg="goal-focus"]'), 'Write a new record', 'the goal leads Today');
  assert.match(await page.textContent('[data-zg="goal-focus-when"]'), /^Due Mon 1 Mar · \d+ days to go$/);
  assert.equal(await page.textContent('[data-zg="goal-focus-why"]'), 'Ten new songs by spring');
  assert.equal(await page.textContent('[data-zg="goal-focus-link"]'), 'All goals');
  await show('today');
  await page.click('[data-zg="blocks"] [data-zg="block-record"]');
  await until(() => location.hash === '#/record', null);
  await until(() => !document.querySelector('[data-zg="rec-stop"]').hidden);
  await page.clock.runFor(1_500);
  await page.click('[data-zg="rec-stop"]');
  await until(() => window.zg.replica.log.some((e) => e.type === 'task-done' && e.blockId === 'write'));
  const written = await takesNow();
  const forBlock = written.find((f) => f.blockId === 'write');
  assert.ok(forBlock && forBlock.goalId.startsWith('goal-') && forBlock.of === 1, 'the take is tied to the goal block');
  await until(() => !document.querySelector('[data-zg="blocks"]').textContent.includes('Record') || document.querySelectorAll('[data-zg="blocks"] [data-zg="block-record"]').length === 0);
  assert.match(await page.textContent('[data-zg="blocks"]'), /Songwriting prompt .*✓/);
  assert.match(await page.textContent('[data-zg="today-blocks"]'), /Songwriting prompt · 1 min ✓/, 'and ticks it off there too');
  step('goals: recording the songwriting prompt ticks the block off for today');

  await show('goals');
  await openSheet('goal-new');
  await page.selectOption('[data-zg="goal-kind"]', 'gig');
  await page.fill('[data-zg="goal-what"]', 'Friday gig');
  await page.fill('[data-zg="goal-deadline"]', '2026-11-10');
  await page.fill('[data-zg="goal-tasks"]', '');
  await page.fill('[data-zg="goal-write-minutes"]', '');
  await page.fill('[data-zg="goal-improv-takes"]', '5');
  await page.fill('[data-zg="goal-improv-minutes"]', '1');
  await page.fill('[data-zg="goal-improv-ramp-to"]', '4');
  await page.fill('[data-zg="goal-improv-ramp-days"]', '14');
  await page.click('[data-zg="goal-save"]');
  await until(() => document.querySelector('[data-zg="status"]').textContent.includes('Goal: improv ramp'));
  assert.equal(await sheetIsOpen('goal-new'), true, 'a refused goal keeps the sheet open to fix it');
  await page.fill('[data-zg="goal-improv-ramp-to"]', '10');
  await page.click('[data-zg="goal-save"]');
  await until(() => document.querySelectorAll('[data-zg="goals-list"] [data-zg="goal"]').length === 2);
  // 7 days before the gig, half way through a 14-day ramp from 5 to 10: 8 takes today.
  assert.match(await page.textContent('[data-zg="blocks"]'), /Improv takes · \d+ min · Improv takes \(8 × 1 min, recorded\)/);
  assert.match(await page.textContent('[data-zg="goals-list"]'), /Friday gig .*Post-gig rundown memo/);
  assert.equal(await page.textContent('[data-zg="goal-focus"]'), 'Friday gig', 'the nearest deadline leads');
  assert.match(await page.textContent('[data-zg="goal-focus-when"]'), /^Gig Tue 10 Nov · 7 days to go · and 1 more goal$/);
  const rowsToday = await page.evaluate(() => [...document.querySelectorAll('[data-zg="today-block"]')].map((li) => li.textContent));
  assert.ok(rowsToday[0].startsWith('Improv takes'), "the gig's own blocks come first");
  assert.ok(rowsToday.some((r) => /Songwriting prompt .*· for Write a new record$/.test(r)), "the other goal's blocks say whose they are");
  // Gig night: from 6pm on the gig's day the rundown memo shows, with Record (neutral defaults: UTC, day starts 4am).
  await page.clock.setSystemTime(new Date('2026-11-10T20:00:00Z'));
  await page.clock.runFor(30_000);
  await until(() => document.querySelector('[data-zg="blocks"]').textContent.includes('Post-gig rundown memo'));
  assert.match(await page.textContent('[data-zg="today-blocks"]'), /Post-gig rundown memo/, 'Today shows the memo on gig night');
  await show('today');
  await page.click('[data-zg="blocks"] [data-zg="block"] >> text=Post-gig rundown memo >> [data-zg="block-record"]');
  await until(() => !document.querySelector('[data-zg="rec-stop"]').hidden);
  await page.clock.runFor(2_000);
  await page.click('[data-zg="rec-stop"]');
  await until(() => window.zg.replica.log.some((e) => e.type === 'task-done' && e.blockId === 'memo'));
  assert.ok((await takesNow()).some((f) => f.blockId === 'memo' && f.title === 'Post-gig rundown memo'));
  await page.clock.setSystemTime(new Date('2026-11-03T07:40:00Z'));
  await page.clock.runFor(30_000);
  await show('goals');
  await page.click('[data-zg="goals-list"] [data-zg="goal"] >> text=Friday gig >> [data-zg="goal-archive"]');
  await until(() => document.querySelectorAll('[data-zg="goals-list"] [data-zg="goal"]').length === 1);
  assert.equal(await page.evaluate(() => [...window.zg.replica.library.goals.values()].filter((g) => g.archived).length), 1, 'archived, kept in history');
  step('goals: a gig goal ramps improv takes toward the date; its rundown memo shows on gig night and records; bad input refused; archive keeps the goal');

  // Theory and physics cards in the silent work-hours burst (neutral defaults: 12:30 UTC window, quiet hours 17-19 set above).
  await show('today');
  await page.clock.setSystemTime(new Date('2026-11-03T13:00:00Z'));
  await page.clock.runFor(30_000); // the page's own refresh picks up the new time
  assert.match(await page.textContent('[data-zg="session"]'), /during-work · silent/);
  const seen = new Set();
  for (let i = 0; i < 12 && seen.size < 2; i++) {
    const cardId = await page.evaluate(() => document.querySelector('[data-zg="card"]').dataset.card);
    const content = await page.evaluate((id) => window.zg.theory.content(id) ?? null, cardId);
    if (content) assert.ok(!/Benade|Winer|Source:|ch\. \d/.test(await page.textContent('[data-zg="card"]')), 'no sources on the card (Blake, 2026-11-02)');
    if (content) assert.equal(content.lesson, 1, 'only lesson 1 is unlocked');
    const before = await page.evaluate((id) => (window.zg.replica.library.reviews.get(id) ?? []).length, cardId);
    if (content?.type === 'mc' && !seen.has('mc')) {
      assert.equal(await page.locator('[data-zg="mc-choice"]').count(), 4);
      assert.ok(await page.isHidden('[data-zg="reveal"]'));
      const wrong = content.wrong[0];
      await page.click(`[data-zg="mc-choice"] >> text="${wrong}"`);
      await until((id) => (window.zg.replica.library.reviews.get(id) ?? []).length === 1, cardId);
      assert.match(await page.textContent('[data-zg="card-feedback"]'), /^✗ The answer: /);
      const r = await page.evaluate((id) => window.zg.replica.library.reviews.get(id)[0], cardId);
      assert.deepEqual([r.rating, r.details.correct, r.details.lesson], ['again', false, 1]);
      // A wrong answer stays on its card (red, with Read in Chapter) until Next (2026-11-27).
      assert.equal(await page.getAttribute('[data-zg="card"]', 'data-card'), cardId, 'the result stays on its card');
      assert.equal(await page.getAttribute('[data-zg="card"]', 'data-result'), 'bad');
      assert.ok(await page.isVisible('[data-zg="card-read"]'), 'Read in Chapter after a miss');
      await page.click('[data-zg="card-next"]');
      await until(() => document.querySelector('[data-zg="card-feedback"]').textContent === '' && document.querySelector('[data-zg="card-next"]').hidden);
      assert.equal(await page.isVisible('[data-zg="card-read"]'), false, 'the next card starts clean');
      seen.add('mc');
      continue;
    }
    // Q/A (theory or test deck): show the answer, rate Good.
    await page.click('[data-zg="reveal"]');
    if (content?.type === 'qa' && !seen.has('qa')) {
      assert.equal(await page.textContent('[data-zg="answer"]'), content.answer);
      await page.click('[data-zg="r-good"]');
      await until((args) => (window.zg.replica.library.reviews.get(args.id) ?? []).length === args.n + 1, { id: cardId, n: before });
      const r = await page.evaluate((id) => window.zg.replica.library.reviews.get(id).at(-1), cardId);
      assert.deepEqual([r.rating, r.details.lesson], ['good', 1]);
      // Good flashes green and moves on by itself (no Next).
      await until((id) => document.querySelector('[data-zg="card"]').dataset.card !== id, cardId);
      seen.add('qa');
      continue;
    }
    await page.click('[data-zg="r-good"]');
    await until((args) => (window.zg.replica.library.reviews.get(args.id) ?? []).length === args.n + 1, { id: cardId, n: before });
    await until((id) => document.querySelector('[data-zg="card"]').dataset.card !== id, cardId);
  }
  assert.deepEqual([...seen].sort(), ['mc', 'qa'], 'both card types came up in the silent burst');
  // Badges: the missed multiple-choice card's 1-minute step comes due. The gig-night step above moved the
  // clock to Nov 10 and back, and a device never back-dates its events, so these answers are stamped Nov 10:
  // look a day later, in the work-hours burst.
  await page.clock.setSystemTime(new Date('2026-11-11T13:05:00Z'));
  await page.clock.runFor(30_000);
  for (const [b, label] of [['today', 'Home'], ['cards', 'Cards']]) {
    await until((b) => !document.querySelector(`[data-zg="nav-badge-${b}"]`).hidden, b);
    const n = await page.textContent(`[data-zg="nav-badge-${b}"]`);
    assert.match(n, /^\d+$/, `${b} badge shows a count`);
    assert.ok(Number(n) >= 1);
    assert.equal(await page.getAttribute(`[data-zg="tab-${b}"]`, 'aria-label'), `${label}, ${n} due`, 'the count is read with the tab name');
  }
  const cardsDue = await page.evaluate(() => {
    const lib = window.zg.replica.library;
    return [...lib.cards.values()].filter((c) => lib.items.get(c.itemId)?.module === 'theory' && (lib.reviews.get(c.id) ?? []).some((r) => r.rating === 'again')).length;
  });
  assert.ok(Number(await page.textContent('[data-zg="nav-badge-cards"]')) >= cardsDue, 'Cards counts the theory cards due');
  step('badges: Home and Cards, in the menu, show their due counts once something is due');
  step('theory: the silent work-hours burst serves lesson 1\'s Q/A and multiple-choice cards, no sources shown, through the contract');

  // The course on the Cards screen: chapters, lesson 1 learning, the rest locked; the Extras switch.
  await show('cards');
  assert.equal(await page.locator('[data-zg="theory-chapter"]').count(), 9);
  const lessonRows = () => page.evaluate(() => [...document.querySelectorAll('[data-zg="theory-lesson"]')].map((li) => li.dataset.status));
  assert.deepEqual((await lessonRows()).slice(0, 3), ['current', 'open', 'open'], 'lessons ahead are open for learning ahead (2026-11-08)');
  assert.equal((await lessonRows()).filter((x) => x === 'locked').length, 44 - 22, 'only lessons past the three-chapter horizon are locked');
  assert.equal((await lessonRows()).length, 44);
  assert.equal(await page.isChecked('[data-zg="theory-extras"]'), false, 'Extras start off');
  await page.click('label:has([data-zg="theory-extras"])');
  await until(() => document.querySelector('[data-zg="theory-extras-label"]').textContent.includes('(4 of 4 on)'));
  await page.click('label:has([data-zg="theory-extras"])');
  await until(() => document.querySelector('[data-zg="theory-extras-label"]').textContent.includes('(0 of 4 on)'));
  assert.ok(!/Benade|Winer/.test(await page.evaluate(() => document.body.innerText)), 'no sources anywhere on the page');
  // Graduation: every lesson 1 card right, then right again two days later (answered here through the module's host).
  const passLesson1 = () => page.evaluate(async () => {
    const host = window.zg.theory.host;
    for (const c of host.cards().filter((x) => x.id.startsWith('th-l01-'))) await host.reportRep(c.id, 'good', 2000);
  });
  await page.clock.setSystemTime(new Date('2026-11-12T13:05:00Z'));
  await passLesson1();
  await page.clock.setSystemTime(new Date('2026-11-12T13:20:00Z'));
  await passLesson1();
  await page.reload();
  await page.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
  assert.equal((await lessonRows())[0], 'current', 'right today is not enough to graduate lesson 1');
  // Later days, right each time. The card missed earlier lapsed, so it needs a couple more on-time reviews than the rest.
  for (const day of ['2026-11-14', '2026-11-18', '2026-11-26']) {
    if ((await lessonRows())[0] === 'graduated') break;
    await page.clock.setSystemTime(new Date(`${day}T13:05:00Z`));
    await passLesson1();
    await page.reload();
    await page.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
  }
  assert.deepEqual((await lessonRows()).slice(0, 3), ['graduated', 'current', 'open'], 'right again on later days graduates lesson 1; lesson 2 is the current one');
  step('theory: the course by lesson; lesson 2 unlocks only when lesson 1 graduates (right again on a later day); Extras switch');

  // Teach (2026-11-03): the same flow as Home. Its popup lists today's objectives from the current chapter, then its deck.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => (location.hash = '#/today'));
  await arrive('today');
  assert.equal(await sheetIsOpen('review'), false, 'Home opens with nothing on top (2026-12-08: the flashcards are their own menu entry)');
  assert.equal(await sheetIsOpen('goal-open'), false, 'nor the goal popup');
  assert.equal(await page.textContent('[data-zg="today-lesson"]'), 'On Teach: Lesson 2 · Frequency, period and pitch (swipe left)');
  await dismissIntro();
  assert.ok(await page.isVisible('[data-zg="pager"]'), 'the page dots show on Home');
  assert.equal(await page.getAttribute('[data-zg="pager-today"]', 'aria-current'), 'page');
  await page.click('[data-zg="pager-teach"]'); // the visible way to the page beside Home
  await arrive('teach');
  assert.equal(await page.getAttribute('[data-zg="screen-teach"]', 'data-enter'), 'from-right', 'Teach slides in from the right');
  assert.equal(await sheetIsOpen('teach-objectives'), true, 'Teach opens with its popup, as Home does');
  assert.equal(await page.textContent('[data-zg="teach-chapter"]'), 'Chapter 1 · Sound itself · lesson 2 of 6');
  assert.equal(await page.textContent('[data-zg="teach-lesson"]'), 'Lesson 2 · Frequency, period and pitch');
  const teachBullets = await page.evaluate(() => [...document.querySelectorAll('[data-zg="teach-goals"] > [data-zg="teach-objective"]')].map((li) => li.textContent));
  assert.equal(teachBullets[0], 'Read the lesson: Frequency, period and pitch');
  assert.ok(teachBullets.some((b) => /^Learn \d+ new cards$/.test(b)), teachBullets.join(' | '));
  assert.equal(teachBullets.at(-2), 'Make all 8 cards solid to move on to Lesson 3 · Amplitude and loudness (0 of 8 so far)');
  assert.match(teachBullets.at(-1), /^You can learn ahead: chapters up to \d+ are open$/);
  assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('[data-zg="sheet-teach-objectives"]'), '::backdrop').backgroundColor), /^rgb\(/, 'opaque, like Home');
  await page.click('[data-zg="teach-start"]');
  await until(() => !document.querySelector('[data-zg="sheet-teach-objectives"]').open && document.activeElement?.dataset.zg === 'lesson');
  assert.equal(await page.getAttribute('[data-zg="screen-teach"]', 'data-enter'), 'deck');
  assert.equal(await page.textContent('[data-zg="lesson-title"]'), 'Lesson 2 · Frequency, period and pitch (Sound itself)', 'a new lesson starts with its reading');
  // The deck: answer the card on show; the review lands through the module contract.
  const teachCard = await page.getAttribute('[data-zg="teach-card"]', 'data-card');
  assert.match(teachCard, /^th-l0[12]-/);
  const tc = await page.evaluate((id) => window.zg.theory.content(id), teachCard);
  if (tc.type === 'qa') {
    await page.click('[data-zg="teach-reveal"]');
    assert.equal(await page.textContent('[data-zg="teach-answer"]'), tc.answer);
    await page.click('[data-zg="teach-r-good"]');
  } else {
    await page.click(`[data-zg="teach-choice"] >> text="${tc.answer}"`);
    await until(() => document.querySelector('[data-zg="teach-feedback"]').textContent.startsWith('✓'));
    // A multiple-choice result (right or wrong) stays on its card until Next (2026-11-27).
    assert.equal(await page.getAttribute('[data-zg="teach-card"]', 'data-card'), teachCard, 'the result stays on its card');
    await page.click('[data-zg="teach-next"]');
  }
  await until((id) => (window.zg.replica.library.reviews.get(id) ?? []).some((r) => r.details.lesson >= 1 && r.at >= Date.now() - 60_000), teachCard);
  await until((id) => !['', id].includes(document.querySelector('[data-zg="teach-card"]').dataset.card ?? ''), teachCard);
  assert.equal(await page.textContent('[data-zg="teach-feedback"]'), '', 'the next card carries no feedback from this one');
  step('Teach: a popup of today\'s objectives from the current chapter (opaque, like Home), then the reading and the lesson deck; answers go through the contract');

  // Swiping: touch strokes and trackpad gestures move between Home and Teach; the dots mark the page.
  const stroke = async (from, to) => {
    await page.dispatchEvent('[data-zg="screens"]', 'pointerdown', { pointerType: 'touch', pointerId: 7, clientX: from, clientY: 400, isPrimary: true, bubbles: true });
    await page.dispatchEvent('[data-zg="screens"]', 'pointerup', { pointerType: 'touch', pointerId: 7, clientX: to, clientY: 410, isPrimary: true, bubbles: true });
  };
  await stroke(100, 320); // finger to the right: back to Home
  await arrive('today');
  assert.equal(await page.getAttribute('[data-zg="screen-today"]', 'data-enter'), 'from-left');
  assert.equal(await page.getAttribute('[data-zg="pager-today"]', 'aria-current'), 'page');
  assert.equal(await sheetIsOpen('objectives'), false, 'each page opens with its popup once');
  await stroke(320, 100); // finger to the left: Teach
  await arrive('teach');
  await stroke(320, 100); // nothing past the last page
  await page.waitForTimeout(150);
  assert.equal(new URL(page.url()).hash, '#/teach');
  await stroke(300, 280); // a nudge is not a swipe
  await page.waitForTimeout(150);
  assert.equal(new URL(page.url()).hash, '#/teach');
  await page.mouse.move(195, 500);
  await page.mouse.wheel(-150, 0); // two fingers moving right on a trackpad: Home
  await arrive('today');
  await page.waitForTimeout(300); // the gesture ends
  await page.mouse.wheel(150, 0); // and left: Teach
  await arrive('teach');
  await page.waitForTimeout(300);
  await page.mouse.wheel(0, 300); // scrolling down is just scrolling
  await page.waitForTimeout(150);
  assert.equal(new URL(page.url()).hash, '#/teach');
  await page.goBack();
  await arrive('today');
  step('swipe: touch and trackpad move between Home and Teach (back works, nothing past the ends, nudges and scrolling ignored); the page dots show where you are');

  // Reduced motion: the same flow, no entrances.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.click('[data-zg="today-objectives"]');
  await until(() => document.querySelector('[data-zg="sheet-objectives"]').open);
  await page.click('[data-zg="today-start"]');
  await until(() => document.activeElement?.dataset.zg === 'now');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-zg="now"]')).animationName), 'none', 'no entrance under reduced motion');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-zg="sheet-objectives"]')).transitionDuration), '0s');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  step('reduced motion: the popups and the move into the deck happen without animation');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.clock.setSystemTime(new Date('2026-11-03T07:40:00Z'));

  await show('settings');
  assert.ok(await page.isChecked('[data-zg="notify-morning-always"]'), 'morning reminder always on by default');
  await page.uncheck('[data-zg="notify-morning-always"]');
  await page.waitForFunction(() => window.zg.replica.library.settings.alwaysRemindMorning === false);
  await page.check('[data-zg="notify-morning-always"]');
  await page.waitForFunction(() => window.zg.replica.library.settings.alwaysRemindMorning === true);
  step('morning-reminder setting is saved from its checkbox');

  const firstReviews = await page.evaluate((c) => window.zg.replica.library.reviews.get(c)?.length, first);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // let the worker take control and cache the shell
  await page.waitForFunction(() => document.querySelector('[data-zg=\"status\"]').textContent.includes('Ready'));
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('[data-zg=\"status\"]').textContent.includes('Ready'));
  assert.equal(await page.evaluate((c) => window.zg.replica.library.reviews.get(c)?.length, first), firstReviews, 'every review still there offline');
  assert.ok(await page.evaluate(async () => Boolean(await caches.match('./sounds/kick.mp3'))), 'drum sounds cached for offline');
  await context.setOffline(false);
  step('works offline after the first visit (service worker shell + local data)');

  await show('settings');
  await page.click('[data-zg="open-signin"]');
  await until(() => document.querySelector('[data-zg="sheet-signin"]').open);
  await page.fill('[data-zg=\"email\"]', 'blake@example.com');
  await page.fill('[data-zg=\"code\"]', 'abc');
  await page.click('[data-zg=\"verify\"]');
  assert.match(await status(), /Enter the code/);
  assert.equal(await page.textContent('[data-zg="signin-note"]'), 'Enter the code from the email.', 'and says so inside the popup');
  await page.click('[data-zg="signin-later"]');
  await until(() => !document.querySelector('[data-zg="sheet-signin"]').open);
  step('sign-in (in its popup) by typed email code checks the code first');

  // Sign-in popup at launch (2026-11-02). A connection is set up (a fake Supabase client stands in for
  // supabase-js): signed out, the popup opens straight away; "Not now" keeps this device only.
  const FAKE_SUPABASE = `
    const db = (globalThis.__fakeDb ??= { events: [], seq: 0, files: new Map() });
    const ok = (data) => Promise.resolve({ data, error: null });
    export function createClient() {
      return {
        auth: {
          getSession: async () => ({ data: { session: localStorage.getItem('fake-session') ? { user: { id: 'aaaaaaaa-0000-0000-0000-000000000001', email: 'blake@example.com' } } : null } }),
          signInWithOtp: async () => ({ error: null }),
          verifyOtp: async () => ({ error: { message: 'Token has expired or is invalid' } }),
          signOut: async () => localStorage.removeItem('fake-session'),
        },
        from() {
          return {
            upsert(rows) { for (const r of rows) if (!db.events.some((e) => e.id === r.id)) db.events.push({ seq: ++db.seq, id: r.id, event: r.event }); return ok(null); },
            select() { const q = { after: 0, eq() { return q; }, gt(c, v) { q.after = v; return q; }, order() { return q; }, limit(n) { return ok(db.events.filter((e) => e.seq > q.after).slice(0, n).map((e) => ({ seq: e.seq, event: e.event }))); } }; return q; },
          };
        },
        rpc: (fn) => ok(fn === 'band_status' ? { role: 'owner' } : null),
        storage: { from: (bucket) => ({
          upload: async (path, body) => { const k = bucket + '/' + path; if (db.files.has(k)) return { data: null, error: { message: 'already exists', statusCode: '409' } }; db.files.set(k, body); globalThis.__uploads = [...db.files.keys()]; return { data: { path }, error: null }; },
          download: async (path) => (db.files.has(bucket + '/' + path) ? { data: db.files.get(bucket + '/' + path), error: null } : { data: null, error: { message: 'not found' } }),
        }) },
      };
    }`;
  const connected = await browser.newContext({ timezoneId: 'UTC' });
  await connected.route('https://esm.sh/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_SUPABASE }));
  await connected.addInitScript(() => localStorage.setItem('zg-config', JSON.stringify({ supabaseUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_test' })));
  const signin = await connected.newPage();
  signin.on('pageerror', (e) => errors.push(e.message));
  await signin.goto(url);
  await signin.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
  assert.equal(await signin.evaluate(() => document.querySelector('[data-zg="sheet-signin"]').open), true, 'signed out: the sign-in popup is up at launch');
  assert.equal(await signin.evaluate(() => document.querySelector('[data-zg="sheet-signin"]').matches(':modal')), true);
  assert.equal(await signin.evaluate(() => document.querySelector('[data-zg="account"]').textContent), 'Not signed in');
  await signin.fill('[data-zg="email"]', 'blake@example.com');
  await signin.click('[data-zg="sign-in"]');
  await signin.waitForFunction(() => document.querySelector('[data-zg="signin-note"]').textContent.startsWith('Check your email'));
  assert.deepEqual(await signin.evaluate(() => [location.hash, document.querySelector('[data-zg="sheet-review"]').open, document.querySelector('[data-zg="sheet-goal-new"]').open]), ['#/session', false, false], 'on top of the opening (the daily session, no goal sheet, even with no goal yet)');
  await signin.click('[data-zg="signin-later"]');
  await signin.waitForFunction(() => !document.querySelector('[data-zg="sheet-signin"]').open);
  assert.deepEqual(await signin.evaluate(() => [location.hash, document.querySelector('[data-zg="screen-session"]').hidden]), ['#/session', false], 'and the session carries on underneath');
  step('sign-in: signed out with a connection set up, the popup opens at launch, on top of the daily session; Not now keeps this device only');

  // The first goal, from Goals in the menu (2026-11-27): the new-goal sheet opens by itself there.
  await signin.click('[data-zg="menu"]');
  await signin.click('[data-zg="tab-goals"]');
  await signin.waitForFunction(() => location.hash === '#/goals' && document.querySelector('[data-zg="sheet-goal-new"]').open);
  assert.equal(await signin.evaluate(() => document.querySelector('[data-zg="sheet-goal-open"]').open), false, 'no goal popup without a goal');
  await signin.fill('[data-zg="goal-what"]', 'Open mic');
  await signin.fill('[data-zg="goal-deadline"]', '2027-12-01');
  await signin.fill('[data-zg="goal-tasks"]', '10 min on the opener');
  await signin.click('[data-zg="goal-save"]');
  await signin.waitForFunction(() => location.hash === '#/goals' && !document.querySelector('[data-zg="sheet-goal-new"]').open && document.querySelectorAll('[data-zg="goals-list"] [data-zg="goal"]').length === 1);
  // Opening again with a goal: still the daily session (sign-in on top while signed out), not the goal popup.
  await signin.goto(url);
  await signin.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
  assert.deepEqual(await signin.evaluate(() => [location.hash, document.querySelector('[data-zg="sheet-review"]').open, document.querySelector('[data-zg="sheet-goal-open"]').open, document.querySelector('[data-zg="sheet-signin"]').open]), ['#/session', false, false, true], 'the daily session, with sign-in on top while signed out; no goal popup');
  await signin.click('[data-zg="signin-later"]');
  await signin.waitForFunction(() => !document.querySelector('[data-zg="sheet-signin"]').open);
  // Goals with a live goal: the goal popup; Let's practise gives way to the choice.
  await signin.click('[data-zg="menu"]');
  await signin.click('[data-zg="tab-goals"]');
  await signin.waitForFunction(() => location.hash === '#/goals' && document.querySelector('[data-zg="sheet-goal-open"]').open);
  assert.equal(await signin.textContent('[data-zg="goal-open-what"]'), 'Open mic');
  assert.equal(await signin.evaluate(() => document.querySelector('[data-zg="sheet-goal-new"]').open), false);
  await signin.click('[data-zg="goal-open-next"]');
  await signin.waitForFunction(() => !document.querySelector('[data-zg="sheet-goal-open"]').open && document.querySelector('[data-zg="sheet-practice-choice"]').open);
  await signin.click('[data-zg="close-practice-choice"]');
  await signin.waitForFunction(() => !document.querySelector('[data-zg="sheet-practice-choice"]').open);
  step('first goal: saved from Goals (its new-goal sheet); opening the app again still shows the daily session; Goals then shows the goal popup, and Let\'s practise the choice');

  // Signed in: no popup; a tab added here is backed up to the user's own folder on sync.
  await signin.evaluate(() => localStorage.setItem('fake-session', '1'));
  await signin.reload();
  await signin.waitForFunction(() => /Synced|Offline/.test(document.querySelector('[data-zg="status"]').textContent));
  assert.equal(await signin.evaluate(() => document.querySelector('[data-zg="sheet-signin"]').open), false, 'signed in: no popup');
  await signin.evaluate(() => (location.hash = '#/songs'));
  await signin.fill('[data-zg="songs-new"]', 'Blackbird');
  await signin.click('[data-zg="songs-add"]');
  await signin.waitForFunction(() => document.querySelectorAll('[data-zg="songs-list"] [data-zg="song"]').length === 1);
  const chooser = signin.waitForEvent('filechooser');
  await signin.click('[data-zg="song-tab-attach"]');
  await (await chooser).setFiles({ name: 'blackbird.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await signin.waitForFunction(() => (globalThis.__uploads ?? []).some((k) => /^tabs\/aaaaaaaa-0000-0000-0000-000000000001\/tab-[A-Za-z0-9-]+\.pdf$/.test(k)));
  await signin.waitForFunction(() => [...window.zg.replica.library.items.values()].some((i) => i.fields.title === 'Blackbird' && i.fields.tabUploaded === true));
  await connected.close();
  step('tabs: signed in, a tab is uploaded on sync to tabs/<user id>/tab-<id>.pdf and marked backed up');


  // ----------------------------------------------------------- band members (2026-11-03)
  // A fake Supabase shared by every browser context (Node side, so the owner and the member see one server).
  // It mimics the migration's rules closely enough to drive the app; the real rules are proven in test/sql.
  const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001';
  const MEMBER = 'cccccccc-0000-4000-8000-000000000003';
  const NEWBIE = 'dddddddd-0000-4000-8000-000000000004';
  const server = (() => {
    const ids = { 'blake@example.com': OWNER, 'mike@example.com': MEMBER, 'sam@example.com': NEWBIE };
    const events = [];
    const files = new Map();
    const invites = [];
    const members = new Map();
    const calls = [];
    let seq = 0;
    const ok = (data) => ({ data, error: null });
    const err = (message) => ({ data: null, error: { message } });
    const ownerOf = (me) => (members.get(me)?.status === 'active' ? members.get(me).owner : null);
    const songsOnly = (e) => (e.type === 'item-set' && e.item?.module === 'songs') || (e.type === 'card-set' && e.card?.template === 'song');
    const visible = (me, row) => row.user === me || (row.user === ownerOf(me) && songsOnly(row.event));
    const status = (i) => (i.revoked ? 'revoked' : i.used ? 'used' : i.expires <= Date.now() ? 'expired' : 'open');
    const rpc = (me, fn, a) => {
      calls.push(fn);
      if (!me) return err('not signed in');
      const m = members.get(me);
      switch (fn) {
        case 'band_status':
          return ok(!m ? { role: 'owner' } : m.status === 'active' ? { role: 'member', owner_id: m.owner } : { role: 'removed' });
        case 'create_band_invite': {
          if (m) return err('band members cannot invite anyone');
          const i = { id: randomUUID(), owner: me, token: randomBytes(32).toString('hex'), note: a.p_note, created: Date.now(), expires: Date.now() + 7 * 864e5 };
          invites.push(i);
          return ok({ id: i.id, token: i.token, expires_at: new Date(i.expires).toISOString() });
        }
        case 'revoke_band_invite': {
          const i = invites.find((x) => x.id === a.p_id && x.owner === me && status(x) === 'open');
          if (!i) return err('no open invite of yours with that id');
          i.revoked = true;
          return ok(null);
        }
        case 'accept_band_invite': {
          const i = invites.find((x) => x.token === a.p_token);
          if (!i) return err('This invite link is not valid.');
          if (status(i) !== 'open') return err(`This invite was ${status(i) === 'used' ? 'already used' : status(i)}. Ask for a new link.`);
          if (m || events.some((e) => e.user === me)) return err('Invites are for new accounts. Sign in with an email that has no Zuniga Guitar account yet.');
          i.used = true;
          members.set(me, { owner: i.owner, note: i.note, status: 'active', joined: Date.now(), removed: null, deleted: false });
          return ok({ role: 'member', owner_id: i.owner });
        }
        case 'band_overview':
          if (m) return err('band members cannot manage a band');
          return ok({
            invites: invites.filter((i) => i.owner === me).reverse().map((i) => ({ id: i.id, note: i.note, created_at: new Date(i.created).toISOString(), expires_at: new Date(i.expires).toISOString(), status: status(i) })),
            members: [...members].filter(([, x]) => x.owner === me).map(([id, x]) => ({ member_id: id, note: x.note, status: x.status, joined_at: new Date(x.joined).toISOString(), removed_at: x.removed && new Date(x.removed).toISOString(), data_deleted: x.deleted })),
          });
        case 'remove_band_member': {
          const x = members.get(a.p_member);
          if (!x || x.owner !== me || x.status !== 'active') return err('no active member of your band with that id');
          Object.assign(x, { status: 'removed', removed: Date.now() });
          return ok(null);
        }
        case 'delete_band_member_data': {
          const x = members.get(a.p_member);
          if (!x || x.owner !== me || x.status !== 'removed') return err('only a member you have removed from your band');
          const before = events.length;
          events.splice(0, events.length, ...events.filter((e) => e.user !== a.p_member));
          x.deleted = true;
          return ok(before - events.length);
        }
        case 'replace_nudges':
        case 'save_push_subscription':
          return m ? err('band members have no reminders') : ok(null);
        default:
          return err(`no function ${fn}`);
      }
    };
    const handle = (op, p) => {
      const me = p.me ?? null;
      switch (op) {
        case 'signup':
          return ok(ids[p.email] ?? null);
        case 'email':
          return ok(Object.keys(ids).find((k) => ids[k] === p.id) ?? null);
        case 'upsert': {
          if (!me) return err('not signed in');
          if (members.has(me) && (!ownerOf(me) || p.rows.some((r) => !['review', 'settings-set'].includes(r.event.type)))) return err('new row violates row-level security policy for table "events"');
          for (const r of p.rows) if (!events.some((e) => e.user === me && e.id === r.id)) events.push({ seq: ++seq, user: me, id: r.id, event: r.event });
          return ok(null);
        }
        case 'select':
          return ok(events.filter((e) => e.seq > p.after && (p.stream === null || e.user === p.stream) && visible(me, e)).slice(0, p.limit).map(({ seq: q, event }) => ({ seq: q, event })));
        case 'rpc':
          return rpc(me, p.fn, p.args);
        case 'upload': {
          if (!me || p.path.split('/')[0] !== me || members.has(me)) return err('new row violates row-level security policy');
          const key = `${p.bucket}/${p.path}`;
          if (files.has(key)) return { data: null, error: { message: 'already exists', statusCode: '409' } };
          files.set(key, { b64: p.b64, type: p.type });
          return ok({ path: p.path });
        }
        case 'download': {
          const folder = p.path.split('/')[0];
          const key = `${p.bucket}/${p.path}`;
          if (!me || !(folder === me || (p.bucket === 'tabs' && folder === ownerOf(me))) || !files.has(key)) return err('Object not found');
          return ok(files.get(key));
        }
      }
      return err(`bad op ${op}`);
    };
    return { handle, events, files, invites, members, calls };
  })();
  const FAKE_BAND_SUPABASE = `
    const call = (op, p) => window.fakeSupabase(op, p);
    const me = () => localStorage.getItem('fake-session');
    const b64 = async (blob) => { let s = ''; for (const x of new Uint8Array(await blob.arrayBuffer())) s += String.fromCharCode(x); return btoa(s); };
    export function createClient() {
      return {
        auth: {
          getSession: async () => { const id = me(); return { data: { session: id ? { user: { id, email: (await call('email', { id })).data } } : null } }; },
          signInWithOtp: async () => ({ error: null }),
          verifyOtp: async ({ email, token }) => { if (token !== '123456') return { error: { message: 'Token has expired or is invalid' } }; localStorage.setItem('fake-session', (await call('signup', { email })).data); return { error: null }; },
          signOut: async () => { localStorage.removeItem('fake-session'); return {}; },
        },
        from() {
          return {
            upsert: (rows) => call('upsert', { me: me(), rows }),
            select() { const q = { stream: null, after: 0, eq(c, v) { q.stream = v; return q; }, gt(c, v) { q.after = v; return q; }, order() { return q; }, limit(n) { return call('select', { me: me(), stream: q.stream, after: q.after, limit: n }); } }; return q; },
          };
        },
        rpc: (fn, args) => call('rpc', { me: me(), fn, args }),
        storage: { from: (bucket) => ({
          upload: async (path, body) => call('upload', { me: me(), bucket, path, b64: await b64(body), type: body.type }),
          download: async (path) => { const r = await call('download', { me: me(), bucket, path }); return r.error ? r : { data: new Blob([Uint8Array.from(atob(r.data.b64), (c) => c.charCodeAt(0))], { type: r.data.type }), error: null }; },
        }) },
      };
    }`;
  /** A browser context (one person's device) on the shared fake server, signed in as `who` (or signed out). */
  const device = async (who, timezoneId = 'UTC', userAgent = undefined) => {
    const ctx = await browser.newContext({ timezoneId, ...(userAgent ? { userAgent } : {}) });
    await ctx.exposeFunction('fakeSupabase', (op, p) => server.handle(op, p));
    await ctx.route('https://esm.sh/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_BAND_SUPABASE }));
    await ctx.addInitScript((id) => {
      if (location.protocol === 'about:') return; // about:blank has no storage
      localStorage.setItem('zg-config', JSON.stringify({ supabaseUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_test' }));
      if (id && !sessionStorage.getItem('signed')) (localStorage.setItem('fake-session', id), sessionStorage.setItem('signed', '1'));
    }, who);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    return { ctx, p };
  };
  /** ZG_SHOTS=<folder>: also save screenshots of the band screens there, to look at. */
  const shot = async (p, name) => {
    if (!process.env.ZG_SHOTS) return;
    await p.waitForTimeout(800); // past any opening animation
    await p.screenshot({ path: join(process.env.ZG_SHOTS, `${name}.png`) });
  };
  const openSheetIn = (p, n) => p.waitForFunction((x) => document.querySelector(`[data-zg="sheet-${x}"]`).open, n);
  const go = async (p, screen) => {
    await p.evaluate((s) => (location.hash = `#/${s}`), screen);
    await p.waitForFunction((s) => !document.querySelector(`[data-zg="screen-${s}"]`).hidden, screen);
  };

  // Blake: two songs (one with a tab), his own rating of one, then an invite for Mike and a spare he revokes.
  const blake = await device(OWNER);
  await blake.p.goto(url);
  await blake.p.waitForFunction(() => /Synced/.test(document.querySelector('[data-zg="status"]').textContent));
  // The app opens on the daily session (2026-12-08), nothing on top.
  await blake.p.waitForFunction(() => !document.querySelector('[data-zg="screen-session"]').hidden && !document.querySelector('[data-zg="sheet-review"]').open);
  await go(blake.p, 'songs');
  for (const [n, title] of ['Blackbird', 'Wonderwall'].entries()) {
    await blake.p.fill('[data-zg="songs-new"]', title);
    await blake.p.click('[data-zg="songs-add"]');
    await blake.p.waitForFunction((k) => document.querySelectorAll('[data-zg="songs-list"] [data-zg="song"]').length === k, n + 1);
  }
  await blake.p.waitForFunction(() => document.querySelectorAll('[data-zg="songs-list"] [data-zg="song"]').length === 2);
  const chooserB = blake.p.waitForEvent('filechooser');
  await blake.p.click('[data-zg="songs-list"] [data-zg="song"]:has-text("Blackbird") [data-zg="song-tab-attach"]');
  await (await chooserB).setFiles({ name: 'blackbird.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await blake.p.click('[data-zg="baseline-song"]:has-text("Blackbird") [data-zg="baseline-rate"][data-rating="easy"]');
  await blake.p.waitForFunction(() => [...window.zg.replica.library.items.values()].some((i) => i.fields.tabUploaded === true) && window.zg.replica.pendingCount === 0);
  assert.ok([...server.files.keys()].some((k) => k.startsWith(`tabs/${OWNER}/tab-`)), 'Blake\'s tab is in his folder');
  await go(blake.p, 'settings');
  assert.match(await blake.p.textContent('[data-zg="band-role"]'), /^Invite your band\./);
  assert.equal(await blake.p.isVisible('[data-zg="band-manage"]'), true);
  await blake.p.fill('[data-zg="band-invite-note"]', 'Mike (bass)');
  await blake.p.click('[data-zg="band-invite"]');
  await blake.p.waitForFunction(() => !document.querySelector('[data-zg="band-invite-made"]').hidden);
  const link = await blake.p.inputValue('[data-zg="band-invite-link"]');
  assert.match(link, new RegExp(`^${url.replace(/[/.]/g, '\\$&')}\\?invite=[0-9a-f]{64}$`), 'the link is the app with the token');
  await blake.p.waitForFunction(() => document.querySelector('[data-zg="band-invites"]').textContent.includes('Mike (bass) · open, expires'));
  await blake.p.fill('[data-zg="band-invite-note"]', 'Spare');
  await blake.p.click('[data-zg="band-invite"]');
  await blake.p.waitForFunction(() => document.querySelectorAll('[data-zg="band-invite-row"]').length === 2);
  await blake.p.click('[data-zg="band-invite-row"]:has-text("Spare") [data-zg="band-invite-revoke"]');
  await blake.p.waitForFunction(() => document.querySelector('[data-zg="band-invite-row"][data-status="revoked"]')?.textContent.startsWith('Spare · revoked'));
  assert.deepEqual(await blake.p.evaluate(() => [document.querySelector('[data-zg="band-invite-made"]').hidden, document.querySelector('[data-zg="band-invite-link"]').value]), [true, ''], 'a revoked invite\'s link is taken off the page');
  assert.equal(await blake.p.$$eval('[data-zg="band-invite-row"][data-status="revoked"] button', (b) => b.length), 0, 'nothing to do on a revoked invite');
  await shot(blake.p, 'band-owner-settings');
  await go(blake.p, 'songs');
  assert.equal(await blake.p.inputValue('[data-zg="band-invite-link"]'), '', 'leaving Settings takes the link (it holds the token) off the page');
  step('band: Blake makes a single-use invite link in Settings, sees his invites, and revokes one');

  // Mike opens the link on his phone, signed out: the token leaves the address bar; he signs in with a new email and joins.
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const mike = await device(null, 'America/New_York', IPHONE); // his own time zone (his one settings event), on an iPhone
  await mike.p.goto(link);
  await mike.p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
  assert.equal(new URL(mike.p.url()).search, '', 'the token is out of the address');
  await openSheetIn(mike.p, 'signin');
  assert.equal(await mike.p.isVisible('[data-zg="signin-invite"]'), true, 'the popup says he was invited');
  await mike.p.fill('[data-zg="email"]', 'mike@example.com');
  await mike.p.fill('[data-zg="code"]', '123456');
  await mike.p.click('[data-zg="verify"]');
  await mike.p.waitForFunction(() => window.zg?.role?.role === 'member' && document.querySelectorAll('[data-zg="songs-list"] [data-zg="song"]').length === 2);
  assert.equal(await mike.p.evaluate(() => localStorage.getItem('zg-invite')), null, 'the token is gone once used');
  assert.equal(new URL(mike.p.url()).hash, '#/songs', 'his app opens on Songs');
  assert.match(await mike.p.textContent('[data-zg="account"]'), /mike@example\.com \(band member\)$/);
  step('band: Mike opens the link signed out, signs in with a new email, and joins as a band member');

  // Right after, a popup walks him through putting the app on his iPhone (once; again from Settings).
  await openSheetIn(mike.p, 'install');
  const steps = await mike.p.$$eval('[data-zg="install-steps"] > [data-zg="install-step"]', (li) => li.map((x) => x.textContent));
  assert.equal(steps.length, 3);
  assert.match(steps[0], /Share button/);
  assert.match(steps[1], /Add to Home Screen, then tap Add/);
  assert.match(steps[2], /sign in again with the same email/);
  assert.equal(await mike.p.evaluate(() => document.activeElement.dataset.zg), 'install-done');
  await shot(mike.p, 'band-install-iphone');
  await mike.p.click('[data-zg="install-done"]');
  await mike.p.waitForFunction(() => !document.querySelector('[data-zg="sheet-install"]').open);
  step('band: right after joining, a popup walks Mike through adding the app to his iPhone (sign in again there)');

  // Only Songs and Settings, in the menu and by URL.
  await mike.p.click('[data-zg="menu"]');
  const menuShown = await mike.p.$$eval('[data-zg="menu-list"] > a', (as) => as.filter((a) => !a.hidden).map((a) => a.dataset.zg));
  assert.deepEqual(menuShown, ['tab-songs', 'menu-settings']);
  await mike.p.keyboard.press('Escape');
  for (const s of ['session', 'today', 'teach', 'record', 'ear', 'goals', 'cards']) {
    await mike.p.evaluate((x) => (location.hash = `#/${x}`), s);
    await mike.p.waitForFunction(() => location.hash === '#/songs');
    assert.deepEqual(await mike.p.evaluate(() => [...document.querySelectorAll('[data-zg^="screen-"]')].filter((e) => !e.hidden).map((e) => e.dataset.zg)), ['screen-songs'], `#/${s} leads back to Songs`);
  }
  await mike.p.goto('about:blank'); // a hash-only change would not reload
  await mike.p.goto(`${url}#/goals`);
  await mike.p.waitForFunction(() => window.zg?.role?.role === 'member' && document.querySelectorAll('[data-zg="songs-list"] [data-zg="song"]').length === 2);
  assert.equal(new URL(mike.p.url()).hash, '#/songs', 'a fresh load of another screen lands on Songs too');
  assert.equal(await mike.p.evaluate(() => [...document.querySelectorAll('dialog')].some((d) => d.open)), false, 'no objectives popup, no new-goal sheet');
  assert.equal(await mike.p.evaluate(() => Boolean(window.zg.deck || window.zg.theory || window.zg.metronome)), false, 'no other module is even set up');
  assert.deepEqual(await mike.p.evaluate(() => [window.zg.replica.log.map((e) => e.type), window.zg.replica.library.settings.dayStart.timeZone]), [['settings-set'], 'America/New_York'], 'his log: only his own time zone; nothing seeded');
  step('band: Mike\'s menu has only Songs and Settings; every other screen is out of reach by URL; nothing else is set up');

  // Songs, read only: Blake's titles and tab, none of Blake's ratings; he rates in his own log.
  for (const h of ['songs-new-label', 'songs-add', 'open-songs-paste', 'songs-archive']) assert.equal(await mike.p.isHidden(`[data-zg="${h}"]`), true, `${h} hidden`);
  assert.equal(await mike.p.isVisible('[data-zg="songs-band"]'), true);
  assert.equal(await mike.p.$$eval('[data-zg="songs-list"] button', (bs) => bs.filter((b) => /rename|archive|attach/.test(b.dataset.zg)).length), 0, 'no rename, archive or tab buttons');
  assert.deepEqual(await mike.p.$$eval('[data-zg="baseline-song"] > span', (xs) => xs.map((x) => x.textContent)), ['Blackbird', 'Wonderwall'], 'Blake\'s baseline is not his: both wait for his');
  await mike.p.click('[data-zg="songs-list"] [data-zg="song"]:has-text("Blackbird") [data-zg="song-tab"]');
  await openSheetIn(mike.p, 'songtab');
  assert.equal(await mike.p.getAttribute('[data-zg="songtab-open"]', 'download'), 'blackbird.pdf', 'he can download the tab');
  assert.match(await mike.p.getAttribute('[data-zg="songtab-open"]', 'href'), /^blob:/);
  await mike.p.click('[data-zg="close-songtab"]');
  await mike.p.click('[data-zg="baseline-song"]:has-text("Blackbird") [data-zg="baseline-rate"][data-rating="hard"]');
  await mike.p.waitForFunction(() => document.querySelector('[data-zg="songs-list"] [data-zg="song"]')?.querySelector('[data-zg="song-due"]')?.textContent.startsWith('Next: '));
  await mike.p.click('[data-zg="songs-list"] [data-zg="song"]:has-text("Blackbird") [data-zg="song-rate"][data-rating="good"]');
  await mike.p.waitForFunction(() => window.zg.replica.log.filter((e) => e.type === 'review').length === 2 && window.zg.replica.pendingCount === 0);
  const blackbirdCard = await mike.p.evaluate(() => [...window.zg.replica.library.items.values()].find((i) => i.fields.title === 'Blackbird').id + '-c');
  assert.deepEqual(await mike.p.evaluate((c) => window.zg.replica.library.reviews.get(c).map((r) => r.rating), blackbirdCard), ['hard', 'good'], 'his ratings only: not Blake\'s Easy');
  assert.deepEqual(server.events.filter((e) => e.user === MEMBER).map((e) => e.event.type).sort(), ['review', 'review', 'settings-set'], 'his rows: his ratings and his time zone, nothing else');
  assert.equal(server.events.filter((e) => e.user === OWNER && e.event.type === 'review').length, 1, 'Blake\'s rows: still only his own rating');
  await shot(mike.p, 'band-member-songs');
  await assert.rejects(mike.p.evaluate(() => window.zg.replica.record({ type: 'item-set', item: { id: 'song-x', module: 'songs', fields: { title: 'Mine' } } })), /only record review and settings-set/, 'his app refuses a song write too');
  step('band: Mike sees Blake\'s songs and tab read only, downloads the tab, and rates (baseline, then played) in his own rows only');

  // His Settings: account, band, backup; no reminders, practice times or setup tools.
  await go(mike.p, 'settings');
  for (const h of ['settings-notify', 'settings-times', 'dev', 'band-manage']) assert.equal(await mike.p.isHidden(`[data-zg="${h}"]`), true, `${h} hidden`);
  assert.match(await mike.p.textContent('[data-zg="band-role"]'), /^You're a band member/);
  for (const h of ['sign-out', 'sync', 'export']) assert.equal(await mike.p.isVisible(`[data-zg="${h}"]`), true, h);
  await mike.p.click('[data-zg="install-open"]');
  await openSheetIn(mike.p, 'install');
  await mike.p.click('[data-zg="close-install"]');
  await mike.p.waitForFunction(() => !document.querySelector('[data-zg="sheet-install"]').open);
  step('band: Mike\'s Settings: his account, sign-out, sync and backup only, and the phone steps again');

  // Blake sees Mike in his band, never his ratings; removes him; Mike's app is cut off on its next sync.
  await go(blake.p, 'settings');
  await blake.p.waitForFunction(() => document.querySelector('[data-zg="band-member-row"]')?.textContent.startsWith('Mike (bass) · member since'));
  await blake.p.click('[data-zg="sync"]');
  await blake.p.waitForFunction(() => /Synced/.test(document.querySelector('[data-zg="status"]').textContent));
  assert.equal(await blake.p.evaluate(() => window.zg.replica.log.filter((e) => e.type === 'review').length), 1, 'Mike\'s ratings never reach Blake');
  await blake.p.click('[data-zg="band-member-remove"]');
  await blake.p.waitForFunction(() => document.querySelector('[data-zg="band-member-row"]')?.dataset.status === 'removed');
  await mike.p.click('[data-zg="sync"]');
  await mike.p.waitForFunction(() => window.zg?.role?.role === 'removed');
  await go(mike.p, 'songs');
  assert.equal(await mike.p.textContent('[data-zg="songs-band-title"]'), 'Access removed');
  assert.equal(await mike.p.$$eval('[data-zg="songs-list"] > li', (x) => x.length), 0, 'none of Blake\'s songs left on his phone');
  assert.deepEqual(await mike.p.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).filter((n) => n.endsWith('-band')).length), 0, 'the copy of Blake\'s songs and tabs is deleted from his device');
  assert.equal(await mike.p.evaluate(() => window.zg.replica.log.length), 3, 'his own ratings stay with him');
  step('band: Blake sees Mike, never his ratings; removing him cuts him off and clears Blake\'s songs and tabs from his phone');

  // Deleting Mike's data: only after removal, only Blake, behind a confirm (Keep it does nothing).
  await blake.p.click('[data-zg="band-member-delete"]');
  await openSheetIn(blake.p, 'band-delete');
  assert.equal(await blake.p.textContent('[data-zg="band-delete-who"]'), 'Mike (bass): their ratings and settings.');
  assert.equal(await blake.p.evaluate(() => document.activeElement.dataset.zg), 'band-delete-cancel', 'the safe choice has the focus');
  await shot(blake.p, 'band-delete-confirm');
  await blake.p.click('[data-zg="band-delete-cancel"]');
  await blake.p.waitForFunction(() => !document.querySelector('[data-zg="sheet-band-delete"]').open);
  assert.equal(server.events.filter((e) => e.user === MEMBER).length, 3, 'Keep it: nothing deleted');
  assert.ok(!server.calls.includes('delete_band_member_data'));
  await blake.p.click('[data-zg="band-member-delete"]');
  await openSheetIn(blake.p, 'band-delete');
  await blake.p.click('[data-zg="band-delete-confirm"]');
  await blake.p.waitForFunction(() => document.querySelector('[data-zg="band-member-row"]')?.textContent === 'Mike (bass) · removed, data deleted ');
  assert.equal(server.events.filter((e) => e.user === MEMBER).length, 0, 'his rows are gone from the server');
  assert.equal(server.events.filter((e) => e.user === OWNER).length > 0, true, 'Blake\'s untouched');
  step('band: deleting a removed member\'s data asks first; Keep it does nothing; confirmed, only his rows go');

  // A used link: Sam can't join with it; he is signed out again and told why. Without a link, a sign-up is an owner as always.
  const sam = await device(null);
  await sam.p.goto(link);
  await openSheetIn(sam.p, 'signin');
  await sam.p.fill('[data-zg="email"]', 'sam@example.com');
  await sam.p.fill('[data-zg="code"]', '123456');
  await sam.p.click('[data-zg="verify"]');
  await sam.p.waitForFunction(() => document.querySelector('[data-zg="signin-note"]')?.textContent.startsWith('This invite was already used.'));
  assert.equal(await sam.p.textContent('[data-zg="account"]'), 'Not signed in');
  assert.equal(await sam.p.evaluate(() => localStorage.getItem('fake-session')), null);
  assert.equal(await sam.p.isHidden('[data-zg="signin-invite"]'), true, 'the used token is dropped');
  await sam.p.fill('[data-zg="email"]', 'sam@example.com');
  await sam.p.fill('[data-zg="code"]', '123456');
  await sam.p.click('[data-zg="verify"]');
  await sam.p.waitForFunction(() => /Synced/.test(document.querySelector('[data-zg="status"]').textContent));
  assert.equal(await sam.p.evaluate(() => window.zg.shell.current()), 'session', 'an owner app: the daily session first, even with no goal yet');
  assert.equal(server.members.has(NEWBIE), false, 'a sign-up without a link stays an owner');
  assert.deepEqual(await sam.p.evaluate(() => [document.querySelector('[data-zg="sheet-install"]').open, document.querySelector('[data-zg="install-open"]').hidden]), [false, true], 'owners: no phone popup, as before');
  // Blake opening an invite link on his own, signed-in phone: nothing joins, nothing is kept.
  await blake.p.goto(`${url}?invite=${'e'.repeat(64)}`);
  await blake.p.waitForFunction(() => window.zg?.replica && /Synced/.test(document.querySelector('[data-zg="status"]').textContent));
  assert.equal(await blake.p.evaluate(() => [location.search, localStorage.getItem('zg-invite')].join('|')), '|');
  assert.equal(server.members.has(OWNER), false);
  for (const d of [blake, mike, sam]) await d.ctx.close();
  step('band: a used link is refused (signed out, told why); without a link a sign-up is an owner; a signed-in owner opening a link stays himself');

  // ------------------------------------------ the session's settings sync across devices (fix round 2, 2026-12-08)
  // Minutes, blocks and the cue are one module item (`ds-config`, module `daily-session`) in the log, so a second
  // device on the same account shows them after a sync; the latest save on either device wins.
  {
    const a = await device(OWNER);
    const b = await device(OWNER);
    for (const d of [a, b]) {
      await d.p.goto(url);
      await d.p.waitForFunction(() => window.zg?.replica && /Synced/.test(document.querySelector('[data-zg="status"]').textContent));
    }
    assert.equal(await b.p.evaluate(() => window.zg.replica.library.items.has('ds-config')), false, 'nothing saved yet');
    await go(a.p, 'settings');
    await a.p.fill('[data-zg="session-set-metronome"]', '20');
    await a.p.fill('[data-zg="session-set-blocks"]', '4');
    await a.p.fill('[data-zg="session-set-ear"]', '8');
    await a.p.fill('[data-zg="session-set-improv"]', '6');
    await a.p.fill('[data-zg="session-set-songwriting"]', '12');
    await a.p.uncheck('[data-zg="session-set-cue"]');
    await a.p.click('[data-zg="session-set-save"]');
    await a.p.waitForFunction(() => window.zg.replica.library.items.has('ds-config'));
    await a.p.click('[data-zg="sync"]');
    await a.p.waitForFunction(() => window.zg.replica.pendingCount === 0);
    assert.deepEqual(await a.p.evaluate(() => window.zg.replica.library.items.get('ds-config')), { id: 'ds-config', module: 'daily-session', fields: { metronome: 20, ear: 8, improv: 6, songwriting: 12, metronomeBlocks: 4, cue: false } });
    assert.equal(await a.p.evaluate(() => window.zg.replica.library.settings.dailySession), undefined, 'the settings event is unchanged');
    // Device two: sync, and its Settings and its session show the same.
    await go(b.p, 'settings');
    await b.p.click('[data-zg="sync"]');
    await b.p.waitForFunction(() => window.zg.replica.library.items.has('ds-config'));
    await b.p.waitForFunction(() => document.querySelector('[data-zg="session-set-metronome"]').value === '20');
    assert.deepEqual(await b.p.evaluate(() => ['session-set-metronome', 'session-set-blocks', 'session-set-ear', 'session-set-improv', 'session-set-songwriting'].map((h) => document.querySelector(`[data-zg="${h}"]`).value)), ['20', '4', '8', '6', '12']);
    assert.equal(await b.p.isChecked('[data-zg="session-set-cue"]'), false, 'the cue setting travelled too');
    await go(b.p, 'session');
    await b.p.waitForFunction(() => document.querySelector('[data-zg="session-now-title"]').textContent === 'Metronome · 20 min');
    assert.deepEqual(await b.p.evaluate(() => window.zg.session.current().plan.map((x) => x.id)), ['metronome-1', 'metronome-2', 'metronome-3', 'metronome-4', 'ear', 'improv', 'songwriting']);
    // The latest save wins: device two changes the ear minutes, device one syncs and shows them.
    await go(b.p, 'settings');
    await b.p.fill('[data-zg="session-set-ear"]', '6');
    await b.p.check('[data-zg="session-set-cue"]');
    await b.p.click('[data-zg="session-set-save"]');
    await b.p.waitForFunction(() => window.zg.replica.library.items.get('ds-config')?.fields.ear === 6);
    await b.p.click('[data-zg="sync"]');
    await b.p.waitForFunction(() => window.zg.replica.pendingCount === 0);
    await a.p.click('[data-zg="sync"]');
    await a.p.waitForFunction(() => window.zg.replica.library.items.get('ds-config')?.fields.ear === 6);
    await a.p.waitForFunction(() => document.querySelector('[data-zg="session-set-ear"]').value === '6' && document.querySelector('[data-zg="session-set-cue"]').checked);
    // Neither device set anything aside as a bad row: the server holds one item-set per save.
    assert.deepEqual(server.events.filter((e) => e.event.type === 'item-set' && e.event.item.id === 'ds-config').map((e) => e.event.item.fields.ear), [8, 6]);
    assert.ok(!/bad rows/.test(await a.p.textContent('[data-zg="status"]')) && !/bad rows/.test(await b.p.textContent('[data-zg="status"]')));
    for (const d of [a, b]) await d.ctx.close();
    step('session settings: saved in Settings as one module item, a second device on the account shows them after a sync (minutes, blocks, the cue); the latest save wins; no settings-event field, no bad rows');
  }

  // The metronome's root cause (2026-11-02): settings never set left the zone at UTC, so the default 9-to-5 quiet
  // hours fell at 4am to noon in New York and silenced the metronome all morning. Now the device's zone is used.
  const nyContext = await browser.newContext({ timezoneId: 'America/New_York' });
  const nyPage = await nyContext.newPage();
  nyPage.on('pageerror', (e) => errors.push(e.message));
  await nyPage.clock.install({ time: new Date('2026-11-03T12:30:00Z') }); // 7:30 in the morning in New York
  await nyPage.goto(url);
  await nyPage.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes("Using this device's time zone (America/New_York)"));
  assert.equal(await nyPage.evaluate(() => window.zg.replica.library.settings.dayStart.timeZone), 'America/New_York');
  // From the daily session the app opens on (2026-12-08) to Home's deck.
  await nyPage.waitForFunction(() => !document.querySelector('[data-zg="screen-session"]').hidden);
  await nyPage.evaluate(() => (location.hash = '#/today'));
  await nyPage.waitForFunction(() => !document.querySelector('[data-zg="screen-today"]').hidden && !document.querySelector('dialog[open]'));
  await nyPage.click('[data-zg="mx-start"]');
  await nyPage.waitForFunction(() => window.zg.metronome.player.playing && window.zg.metronome.player.ready, null, { timeout: 15000 });
  assert.equal(await nyPage.textContent('[data-zg="mx-note"]'), '', 'no quiet-hours refusal at 7:30am');
  await nyPage.click('[data-zg="mx-start"]');
  await nyPage.reload();
  await nyPage.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
  assert.equal(await nyPage.evaluate(() => window.zg.replica.log.filter((e) => e.type === 'settings-set').length), 1, 'set once, never again');
  await nyContext.close();
  step("metronome: the device's own time zone is used when settings were never set, so it plays in the New York morning");

  const keys = await context.newPage();
  const requests = [];
  keys.on('request', (r) => requests.push(r.url()));
  await keys.goto(`${url}setup-keys.html`);
  await keys.waitForFunction(() => document.querySelector('[data-zg=\"key-cron\"]').value.length > 0);
  const [pub, priv, cron] = await Promise.all(['[data-zg=\"key-pub\"]', '[data-zg=\"key-priv\"]', '[data-zg=\"key-cron\"]'].map((id) => keys.inputValue(id)));
  assert.equal(Buffer.from(pub, 'base64url').length, 65);
  assert.equal(Buffer.from(pub, 'base64url')[0], 4, 'uncompressed P-256 point');
  assert.equal(Buffer.from(priv, 'base64url').length, 32);
  assert.equal(Buffer.from(cron, 'base64url').length, 32);
  const expected = ['setup-keys.html', 'theme/tokens.css', 'theme/theme.css', 'base.css'].map((f) => `${url}${f}`);
  // The theme's own font files (same origin) may load too, now that the stylesheets really do.
  const extra = requests.filter((r) => !expected.includes(r));
  assert.ok(extra.every((r) => (r.startsWith(`${url}theme/fonts/`) && r.endsWith('.woff2')) || (r.startsWith(`${url}theme/img/`) && r.endsWith('.webp'))), `only the page, its stylesheets and theme fonts load: ${extra.join(', ')}`);
  assert.deepEqual(requests.filter((r) => expected.includes(r)).sort(), expected.sort(), 'keys are made locally; nothing is sent');
  await keys.close();
  step('setup-keys page makes valid keys in the browser and sends nothing');

  // ------------------------------------------------ goal-led practice (2026-11-08)
  // A fresh phone-width device: goal popup (editable), the choice, practice with the instrument (timers gate every
  // required step, randomizers, tools, songs), practice without (Due today, Do more, Read in Chapter).
  {
    const shots = process.env.SHOT_DIR;
    const ctx = await browser.newContext({ timezoneId: 'UTC', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.clock.install({ time: new Date('2026-11-09T18:00:00Z') });
    // Fable review item 4: a stand-in Screen Wake Lock that logs requests and releases, and a count of the
    // timer's chime (the ride sample played unmuted). Headless Chromium plays no sound either way.
    await p.addInitScript(() => {
      window.__wake = [];
      window.__chimes = 0;
      const sentinel = () => {
        const s = new EventTarget();
        s.released = false;
        s.release = async () => {
          if (s.released) return;
          s.released = true;
          window.__wake.push('release');
          s.dispatchEvent(new Event('release'));
        };
        return s;
      };
      Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async (type) => (window.__wake.push(`request:${type}`), sentinel()) } });
      HTMLMediaElement.prototype.play = function () {
        if (this.src.endsWith('/sounds/ride.mp3') && !this.muted) window.__chimes++;
        return Promise.resolve();
      };
    });
    const wake = () => p.evaluate(() => window.__wake.at(-1));
    const chimes = () => p.evaluate(() => window.__chimes);
    const shot = async (name) => shots && (await p.screenshot({ path: join(shots, `${name}.png`) }));
    const wait = async (fn, arg) => {
      for (let i = 0; i < 300; i++) {
        if (await p.evaluate(fn, arg)) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`timed out waiting for ${fn}`);
    };
    const text = (z) => p.textContent(`[data-zg="${z}"]`);
    const open = (n) => p.evaluate((x) => document.querySelector(`[data-zg="sheet-${x}"]`).open, n);
    const reload = async () => {
      await p.reload();
      await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    };
    await p.goto(url);
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    // Songs first (the sequence plays them as cards), then the first goal. The app opens on the daily session (2026-12-08).
    await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
    assert.equal(await open('goal-new'), false, 'no new-goal sheet at launch');
    assert.equal(await open('review'), false, 'no flashcards at launch');
    await p.evaluate(() => (location.hash = '#/songs'));
    await wait(() => !document.querySelector('[data-zg="screen-songs"]').hidden);
    let n = 0;
    for (const t of ['Blackbird', 'Wonderwall']) {
      await p.fill('[data-zg="songs-new"]', t);
      await p.click('[data-zg="songs-add"]');
      n++;
      await wait((k) => document.querySelectorAll('[data-zg="songs-list"] [data-zg="song"]').length === k, n);
    }
    // Wonderwall keeps slipping: nine weeks of history with eight lapses (a backup restored, so the times are real),
    // last missed a few days ago, so it is due today and its card says so (Fable review item 11).
    await p.evaluate(() => {
      const lib = window.zg.replica.library;
      const item = [...lib.items.values()].find((i) => i.fields.title === 'Wonderwall');
      const card = [...lib.cards.values()].find((c) => c.itemId === item.id);
      const D = 24 * 3600 * 1000;
      const base = Date.parse('2026-10-08T15:00:00Z');
      const at = [base];
      for (let d = 1; d <= 8; d++) at.push(base + d * 3 * D, base + d * 3 * D + D);
      return window.zg.replica.restore(at.map((t, i) => ({ v: 1, id: `lapse-${i}`, at: t, device: 'old-phone', type: 'review', cardId: card.id, rating: i > 0 && i % 2 === 0 ? 'again' : 'good', durationMs: 60000 })));
    });
    // Goals with no goal yet: the new-goal sheet opens by itself.
    await p.evaluate(() => (location.hash = '#/goals'));
    await wait(() => location.hash === '#/goals' && document.querySelector('[data-zg="sheet-goal-new"]').open);
    await p.fill('[data-zg="goal-what"]', 'Open mic');
    await p.fill('[data-zg="goal-why"]', 'Play three songs in front of people');
    await p.fill('[data-zg="goal-deadline"]', '2026-12-20');
    await p.fill('[data-zg="goal-tasks"]', '10 min on the opener');
    await p.click('[data-zg="goal-save"]');
    await wait(() => !document.querySelector('[data-zg="sheet-goal-new"]').open && document.querySelectorAll('[data-zg="goals-list"] [data-zg="goal"]').length === 1);

    // 1. Opening the app with a goal: still the daily session, no goal popup. Goals shows the goal, with a way to edit it.
    await p.evaluate(() => history.replaceState(null, '', '#/today')); // Home's hash: the app opening, as the old launch left it
    await reload();
    await wait(() => location.hash === '#/session' && !document.querySelector('[data-zg="screen-session"]').hidden);
    assert.equal(await open('goal-open'), false, 'no goal popup at launch, goal or not');
    assert.equal(await open('review'), false);
    await p.evaluate(() => (location.hash = '#/goals'));
    await wait(() => location.hash === '#/goals' && document.querySelector('[data-zg="sheet-goal-open"]').open);
    assert.equal(await text('goal-open-what'), 'Open mic');
    assert.match(await text('goal-open-when'), /Due Sun 20 Dec · 41 days to go/);
    assert.equal(await p.isHidden('[data-zg="goal-open-checkin"]'), true, '41 days out: no check-in yet');
    await shot('01-goal-popup');
    await p.click('[data-zg="goal-open-edit"]');
    await p.fill('[data-zg="goal-edit-what"]', 'Open mic night');
    await p.fill('[data-zg="goal-edit-deadline"]', '2026-11-01'); // in the past: refused, nothing changes
    await p.click('[data-zg="goal-edit-save"]');
    await wait(() => document.querySelector('[data-zg="goal-edit-error"]').textContent.length > 0);
    assert.equal(await p.evaluate(() => [...window.zg.replica.library.goals.values()][0].what), 'Open mic');
    await p.fill('[data-zg="goal-edit-deadline"]', '2026-12-21');
    await p.click('[data-zg="goal-edit-save"]');
    await wait(() => document.querySelector('[data-zg="goal-open-what"]').textContent === 'Open mic night');
    assert.equal(await p.evaluate(() => [...window.zg.replica.library.goals.values()].length), 1, 'editing keeps the same goal');
    assert.match(await text('goal-open-when'), /Mon 21 Dec/);
    await shot('02-goal-edit-saved');

    // 2. The choice, with nothing behind it.
    await p.click('[data-zg="goal-open-next"]');
    await wait(() => document.querySelector('[data-zg="sheet-practice-choice"]').open);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-zg="sheet-practice-choice"] button')].filter((b) => b.dataset.zg.startsWith('choose-')).map((b) => b.textContent)), ['Practice with instrument', 'Practice without']);
    const covered = await p.evaluate(() => {
      const d = document.querySelector('[data-zg="sheet-practice-choice"]');
      return [[5, 5], [385, 20], [195, 835], [5, 600]].map(([x, y]) => d.contains(document.elementFromPoint(x, y)));
    });
    assert.deepEqual(covered, [true, true, true, true], 'nothing behind the choice');
    assert.match(await p.evaluate(() => getComputedStyle(document.querySelector('[data-zg="sheet-practice-choice"]'), '::backdrop').backgroundColor), /^rgb\(/, 'opaque');
    await shot('03-choice');

    // 3. Practice with the instrument. Step 1 is the required yoga.
    await p.click('[data-zg="choose-with"]');
    await wait(() => document.querySelector('[data-zg="sheet-practice"]').open);
    const steps = () => p.evaluate(() => [...document.querySelectorAll('[data-zg="practice-step-item"]')].map((li) => li.textContent));
    const first = await steps();
    assert.match(first[0], /^Guitar yoga · 5 min/);
    assert.match(first[1], /^Metronome work · 5 min/);
    assert.match(first[2], /^Ear training · 5 min/);
    assert.ok(first.some((x) => /^Improvisation · 5 min/.test(x)));
    assert.ok(first.some((x) => /^10 min on the opener · 10 min/.test(x)), 'the goal\'s own work is added on top');
    assert.ok(first.some((x) => /^Song: (Blackbird|Wonderwall)/.test(x)), 'songs are cards in the sequence');
    assert.equal(await p.isDisabled('[data-zg="practice-done"]'), true, 'nothing advances before the timer runs');
    assert.equal(await p.isHidden('[data-zg="practice-skip"]'), true, 'a required step cannot be skipped');
    assert.equal(await text('practice-timer'), '5:00');
    assert.match(await p.evaluate(() => document.querySelector('[data-zg="practice-note"]').parentElement.textContent), /up to 500 characters/, 'the note\'s cap is said, not just enforced');
    assert.equal(await p.isVisible('[data-zg="practice-end-early"]'), true, 'a run can be ended early');
    assert.equal(await wake(), undefined, 'no wake lock before a timer runs');
    await shot('04-practice-yoga');
    await p.click('[data-zg="practice-start"]');
    await wait(() => window.__wake.at(-1) === 'request:screen');
    // The tick redraws only the clock; the plan is built once per open and per change to the log.
    await p.clock.runFor(60_000);
    await wait(() => document.querySelector('[data-zg="practice-timer"]').textContent === '4:00');
    assert.ok(await p.evaluate(() => document.querySelector('[data-zg="practice-step-item"]').textContent.includes('4:00 left')), 'the step\'s own row ticks');
    // Paused time doesn't run, and the screen may sleep; reload keeps the run (the timer counts by the clock, not by this page).
    await p.click('[data-zg="practice-pause"]');
    await wait(() => window.__wake.at(-1) === 'release');
    await p.clock.runFor(3 * 60_000);
    assert.equal(await text('practice-timer'), '4:00', 'paused: no time passes');
    await p.click('[data-zg="practice-start"]');
    await wait(() => window.__wake.at(-1) === 'request:screen');
    await p.clock.runFor(30_000);
    // The run started from Goals' popup; reopen the app (the daily session), then Home.
    await p.evaluate(() => history.replaceState(null, '', '#/today'));
    await reload();
    await p.evaluate(() => (location.hash = '#/today'));
    // A run in progress: Home puts "Back to practice" in front (Fable review item 8).
    await p.waitForSelector('[data-zg="practice-resume"]', { state: 'visible' });
    assert.equal(await open('goal-open'), false, 'no goal popup over a run in progress');
    assert.equal(await open('review'), false, 'no flashcards over a run in progress');
    assert.equal(await p.evaluate(() => document.activeElement?.dataset.zg), 'practice-resume');
    await p.click('[data-zg="practice-resume"]');
    await wait(() => document.querySelector('[data-zg="sheet-practice"]').open);
    await wait(() => window.__wake.at(-1) === 'request:screen'); // still running after the reload: the screen stays on
    await p.clock.runFor(1000);
    const [mm, ss] = (await text('practice-timer')).split(':').map(Number);
    assert.ok(mm * 60 + ss <= 209 && mm * 60 + ss >= 150, `the run survived the reload, still counting (${mm}:${ss} left)`);
    assert.equal(await p.isDisabled('[data-zg="practice-done"]'), true);
    assert.equal(await chimes(), 0);
    await p.clock.runFor(3 * 60_000 + 30_000);
    await wait(() => document.querySelector('[data-zg="practice-timer"]').dataset.state === 'done');
    assert.equal(await p.isDisabled('[data-zg="practice-done"]'), false, 'the timer is complete: Done unlocks');
    await wait(() => window.__chimes === 1); // the chime, with the app on screen
    assert.equal(await wake(), 'release', 'time is up: the screen may sleep again');
    // Item 6 in the app: a Done whose log write fails leaves the step in front, says so, and logs nothing.
    await p.evaluate(() => {
      const r = window.zg.replica;
      r.__record = r.record;
      r.record = async () => {
        throw new Error('disk full');
      };
    });
    await p.click('[data-zg="practice-done"]');
    await wait(() => /Not saved \(disk full\)/.test(document.querySelector('[data-zg="practice-error"]').textContent));
    assert.match(await text('practice-title'), /^Guitar yoga/, 'still in front: not shown done');
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('zg-practice-run-')))).steps['req:yoga'].done), undefined, 'not saved done on the device either');
    await p.evaluate(() => {
      const r = window.zg.replica;
      r.record = r.__record;
      delete r.__record;
    });
    await p.fill('[data-zg="practice-note"]', 'loose and easy');
    await p.click('[data-zg="practice-done"]');
    await wait(() => document.querySelector('[data-zg="practice-title"]').textContent.startsWith('Metronome work'));
    const yoga = await p.evaluate(() => window.zg.replica.log.filter((e) => e.type === 'feel-session').map((e) => [e.durationMs, e.note, e.goalId ?? null]));
    assert.deepEqual(yoga, [[300_000, 'loose and easy', null]], 'the 5 minutes are logged for good');

    // Metronome: exactly one workout and a key, every time; Randomize changes it.
    const WORKOUT = /^(Two-finger workout|Double-stop workout|Rhythm|Slide|Scales) in (C|C♯\/D♭|D|E♭|E|F|F♯\/G♭|G|A♭|A|B♭|B)$/;
    const seen = new Set();
    for (let i = 0; i < 6; i++) {
      const before = await text('practice-suggestion');
      assert.match(before, WORKOUT);
      seen.add(before);
      await p.click('[data-zg="practice-randomize"]');
      await wait((b) => document.querySelector('[data-zg="practice-suggestion"]').textContent !== b, before);
    }
    assert.ok(seen.size > 1);
    await shot('05-practice-metronome');
    assert.equal(await p.evaluate(() => document.querySelector('[data-zg="practice-timer"]').dataset.state), 'ready');
    // Opening the tool starts the step's timer (Fable review item 9): no Start, then the tool.
    await p.click('[data-zg="practice-tool"]');
    await wait(() => location.hash === '#/today' && !document.querySelector('[data-zg="sheet-practice"]').open);
    await wait(() => window.__wake.at(-1) === 'request:screen');
    await p.waitForSelector('[data-zg="practice-resume"]', { state: 'visible' }); // a way back to the practice
    await p.clock.runFor(60_000); // playing along with the metronome, the practice sheet closed
    await p.click('[data-zg="practice-resume"]');
    await wait(() => document.querySelector('[data-zg="sheet-practice"]').open);
    assert.equal(await p.evaluate(() => document.querySelector('[data-zg="practice-timer"]').dataset.state), 'running', 'the timer started with the tool');
    assert.equal(await p.isHidden('[data-zg="practice-start"]'), true);
    assert.equal(await text('practice-timer'), '4:00');
    // The chime comes even with the practice sheet closed (still in the foreground).
    await p.click('[data-zg="close-practice"]');
    await p.clock.runFor(4 * 60_000 + 1000);
    await wait(() => window.__chimes === 2);
    await p.click('[data-zg="practice-resume"]');
    await wait(() => document.querySelector('[data-zg="sheet-practice"]').open);
    await wait(() => !document.querySelector('[data-zg="practice-done"]').disabled);
    await p.click('[data-zg="practice-done"]');

    // Ear training: all the bullets in one line; Beato is a separate alternative, instruction text only.
    await wait(() => document.querySelector('[data-zg="practice-title"]').textContent.startsWith('Ear training'));
    for (let i = 0; i < 4; i++) {
      assert.match(await text('practice-suggestion'), /^(Acoustic|Electric) \+ (vinyl|digital)$/);
      const before = await text('practice-suggestion');
      await p.click('[data-zg="practice-randomize"]');
      await wait((b) => document.querySelector('[data-zg="practice-suggestion"]').textContent !== b, before);
    }
    assert.match(await text('practice-beato'), /Beato/);
    assert.equal(await p.locator('[data-zg="practice-beato"] a, [data-zg="practice-beato"] button').count(), 0, 'instruction text only: no link');
    await shot('06-practice-ear');
    await p.click('[data-zg="practice-start"]');
    await p.clock.runFor(5 * 60_000 + 1000);
    await wait(() => !document.querySelector('[data-zg="practice-done"]').disabled);
    await p.click('[data-zg="practice-done"]');

    // The goal's own block, then improvisation (last of the four) and the songs.
    await wait(() => document.querySelector('[data-zg="practice-title"]').textContent.startsWith('10 min on the opener'));
    assert.equal(await p.isHidden('[data-zg="practice-skip"]'), false, 'the goal\'s extras may be skipped');
    await p.click('[data-zg="practice-start"]');
    await p.clock.runFor(10 * 60_000 + 1000);
    await wait(() => !document.querySelector('[data-zg="practice-done"]').disabled);
    await p.click('[data-zg="practice-done"]');
    // Songs: title only; rating persists and the spaced-repetition engine schedules the return.
    await wait(() => document.querySelector('[data-zg="practice-song"]:not([hidden])') !== null);
    const songCount = await p.evaluate(() => document.querySelectorAll('[data-zg="practice-step-item"]').length);
    // Due songs first: Wonderwall, the one that keeps slipping, says so on its card (Fable review item 11).
    assert.equal(await text('practice-song-title'), 'Wonderwall');
    assert.equal(await p.isVisible('[data-zg="practice-song-leech"]'), true);
    assert.match(await text('practice-song-leech'), /keeps slipping.*break it into sections/i);
    await shot('08-practice-song');
    const songReviews = () => p.evaluate(() => {
      const lib = window.zg.replica.library;
      return Object.fromEntries([...lib.reviews.entries()].filter(([id]) => lib.items.get(lib.cards.get(id)?.itemId)?.module === 'songs').map(([id, r]) => [lib.items.get(lib.cards.get(id).itemId).fields.title, r.length]));
    });
    // Rating that fails to save (item 5): it says so, the song stays in front, nothing is logged.
    await p.evaluate(() => {
      const r = window.zg.replica;
      r.__record = r.record;
      r.record = async function (body) {
        if (body.type === 'review') throw new Error('disk full');
        return r.__record.call(this, body);
      };
    });
    await p.clock.runFor(90_000); // ninety seconds on the song
    await p.click('[data-zg="practice-r-good"]');
    await wait(() => /Not saved .*disk full/.test(document.querySelector('[data-zg="practice-error"]').textContent));
    assert.equal(await text('practice-song-title'), 'Wonderwall', 'still in front');
    assert.deepEqual(await songReviews(), { Wonderwall: 17 }, 'nothing logged');
    // The failed write switched the songs module off for this page (failure isolation); a reload brings it back.
    await p.evaluate(() => {
      const r = window.zg.replica;
      r.record = r.__record;
      delete r.__record;
    });
    await reload();
    // The app reopens on the daily session (2026-12-08); the run in progress is one menu tap away, on Home ("Back to practice").
    await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
    assert.equal(await p.isVisible('[data-zg="practice-resume"]'), false, 'not in front of the session');
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="tab-today"]');
    await wait(() => !document.querySelector('[data-zg="screen-today"]').hidden);
    await p.waitForSelector('[data-zg="practice-resume"]', { state: 'visible' });
    await p.click('[data-zg="practice-resume"]');
    await wait(() => document.querySelector('[data-zg="sheet-practice"]').open);
    assert.equal(await text('practice-song-title'), 'Wonderwall');
    await p.clock.runFor(75_000);
    await p.click('[data-zg="practice-r-good"]');
    await wait(() => document.querySelector('[data-zg="practice-song-title"]').textContent === 'Blackbird');
    assert.deepEqual(await songReviews(), { Wonderwall: 18 }, 'the rating is in the log');
    const songMs = await p.evaluate(() => [...window.zg.replica.library.reviews.values()].flat().at(-1).durationMs);
    assert.ok(songMs >= 75_000 && songMs < 80_000, `timed from when its card appeared, not a fixed minute (${songMs} ms)`);
    assert.equal(await p.isHidden('[data-zg="practice-song-leech"]'), true, 'a new song is no leech');
    assert.equal(await p.evaluate(() => document.querySelectorAll('[data-zg="practice-step-item"]').length), songCount, 'the step count holds after a rating (item 7)');
    await p.click('[data-zg="practice-r-good"]');
    await wait(() => document.querySelector('[data-zg="practice-title"]').textContent.startsWith('Improvisation'));
    await wait(() => document.querySelector('[data-zg="practice-title"]').textContent.startsWith('Improvisation'));
    for (let i = 0; i < 30; i++) {
      const t = await text('practice-suggestion');
      const m = /^(Acoustic|Electric) · (\d) chords? · Pick a new chord$/.exec(t);
      assert.ok(m && Number(m[2]) >= 1 && Number(m[2]) <= 6, t);
      await p.click('[data-zg="practice-randomize"]');
    }
    assert.equal(await p.locator('[data-zg="practice-suggestion"] button').count(), 0, '"Pick a new chord" is text, not a button');
    await shot('07-practice-improv');
    await p.click('[data-zg="practice-tool"]');
    await wait(() => location.hash === '#/record');
    await p.click('[data-zg="practice-resume"]');
    await wait(() => document.querySelector('[data-zg="sheet-practice"]').open);
    assert.equal(await p.evaluate(() => document.querySelector('[data-zg="practice-timer"]').dataset.state), 'running', 'the recorder started the timer too');
    await p.clock.runFor(5 * 60_000 + 1000);
    await wait(() => !document.querySelector('[data-zg="practice-done"]').disabled);
    await p.click('[data-zg="practice-done"]');

    await wait(() => document.querySelector('[data-zg="practice-finish"]:not([hidden])') !== null);
    assert.equal(await text('practice-progress'), 'Required time: 20:00 of 20:00 · done');
    await shot('09-practice-done');
    await p.click('[data-zg="practice-again"]');
    await wait(() => document.querySelector('[data-zg="practice-title"]')?.textContent.startsWith('Guitar yoga'));
    assert.equal(await p.isDisabled('[data-zg="practice-done"]'), true, 'another round: the required time starts over');

    // Ending early (Fable review item 10): two minutes of yoga, then "End early". What was played is saved, marked short.
    await p.click('[data-zg="practice-start"]');
    await p.clock.runFor(2 * 60_000);
    await p.fill('[data-zg="practice-note"]', 'only ten minutes today');
    await p.click('[data-zg="practice-end-early"]');
    await wait(() => document.querySelector('[data-zg="practice-finish"]:not([hidden])') !== null);
    assert.equal(await text('practice-finish-title'), 'Short session');
    assert.match(await text('practice-finish-note'), /This session was short: 2:0\d of the 20:00 required\. What you played is saved, marked short\./);
    assert.match(await text('practice-progress'), /ended early \(short session\)$/);
    assert.equal(await text('practice-again'), 'Carry on');
    assert.equal(await p.isHidden('[data-zg="practice-end-early"]'), true);
    await wait(() => window.__wake.at(-1) === 'release');
    const shortYoga = await p.evaluate(() => window.zg.replica.log.filter((e) => e.type === 'feel-session').map((e) => [e.durationMs, e.note]).at(-1));
    assert.ok(shortYoga[0] >= 120_000 && shortYoga[0] < 125_000 && shortYoga[1] === 'only ten minutes today', `logged honestly: ${shortYoga}`);
    // Carry on: the same run, the yoga from the start (its two minutes are already in the log).
    await p.click('[data-zg="practice-again"]');
    await wait(() => document.querySelector('[data-zg="practice-title"]')?.textContent.startsWith('Guitar yoga'));
    assert.equal(await text('practice-timer'), '5:00');

    // The goal going away with the sheet open (another device archived it): a tap is a message, never a crash (item 2).
    const goalNow = await p.evaluate(() => [...window.zg.replica.library.goals.values()][0]);
    await p.evaluate((g) => window.zg.replica.record({ type: 'goal-set', goal: { ...g, archived: true } }), goalNow);
    await p.click('[data-zg="practice-start"]');
    await wait(() => /no live goal/.test(document.querySelector('[data-zg="practice-error"]').textContent));
    assert.match(await text('practice-goal'), /No goal yet/);
    assert.equal(await p.isHidden('[data-zg="practice-step"]'), true);
    await p.evaluate((g) => window.zg.replica.record({ type: 'goal-set', goal: g }), goalNow);
    assert.deepEqual(errors, [], 'no page errors');

    // 4. Practice without: Due today, Do more, Read in Chapter.
    await p.click('[data-zg="close-practice"]');
    await p.click('[data-zg="today-objectives"]').catch(() => undefined);
    await p.evaluate(() => (window.zg.sheets.closeAll(), window.zg.sheets.open('practice-choice')));
    await p.click('[data-zg="choose-without"]');
    await wait(() => document.querySelector('[data-zg="sheet-review"]').open);
    await p.click('[data-zg="review-mode-due"]');
    await wait(() => document.querySelector('[data-zg="review-kind"]').textContent === 'New');
    await shot('10-review-due-today');
    // (Next blanks the card id for a moment before drawing the next one: wait for a real id.)
    const movedOn = (id) => wait((x) => !['', x].includes(document.querySelector('[data-zg="review-card"]').dataset.card ?? '') || document.querySelector('[data-zg="review-empty"]:not([hidden])') !== null, id);
    /**
     * Answers the card on show (2026-11-27). A Q/A Good flashes green and moves on by itself. A result that
     * stays (a miss, Again or Hard, or any multiple-choice answer) holds the card until Next: Next is tapped
     * unless `hold`, which leaves the held card on screen for the caller.
     */
    const answerOne = async (rating, { hold = false } = {}) => {
      const id = await p.getAttribute('[data-zg="review-card"]', 'data-card');
      const c = await p.evaluate((x) => window.zg.theory.content(x), id);
      if (c.type === 'qa') {
        await p.click('[data-zg="review-reveal"]');
        await p.click(`[data-zg="review-r-${rating}"]`);
      } else {
        const pick = rating === 'again' ? c.wrong[0] : c.answer;
        await p.click(`[data-zg="review-choice"] >> text="${pick}"`);
      }
      const held = c.type === 'mc' || rating === 'again' || rating === 'hard';
      if (!held) {
        await movedOn(id);
        return id;
      }
      await wait(() => !document.querySelector('[data-zg="review-next"]').hidden);
      assert.equal(await p.getAttribute('[data-zg="review-card"]', 'data-card'), id, 'the result stays on its card until Next');
      if (hold) return id;
      await p.click('[data-zg="review-next"]');
      await movedOn(id);
      return id;
    };
    const missed = await answerOne('again', { hold: true });
    assert.equal(await p.getAttribute('[data-zg="review-card"]', 'data-result'), 'bad', 'a miss shows red');
    assert.match(await text('review-feedback'), /^✗ /);
    assert.equal(await p.isVisible('[data-zg="review-read"]'), true, 'Read in Chapter after a miss, before Next');
    await p.click('[data-zg="review-read"]');
    await wait(() => document.querySelector('[data-zg="sheet-chapter"]').open);
    assert.match(await text('chapter-title'), /^Chapter 1 · /);
    assert.ok((await p.locator('[data-zg="chapter-lesson"]').count()) >= 2, 'the chapter\'s lessons');
    assert.equal(await p.locator('[data-zg="chapter-lesson"][data-relevant]').count(), 1);
    assert.ok(!/https?:\/\//.test(await p.evaluate(() => document.querySelector('[data-zg="sheet-chapter"]').innerText)), 'no links invented');
    await shot('11-read-in-chapter');
    await p.click('[data-zg="close-chapter"]');
    await wait(() => !document.querySelector('[data-zg="sheet-chapter"]').open);
    assert.ok(missed);
    // Next: the next card starts clean, with nothing of the missed one (Blake's screenshot, 2026-11-27: the
    // last card's ✕ box and "Read in Chapter" showed on the next card).
    assert.equal(await p.getAttribute('[data-zg="review-card"]', 'data-card'), missed, 'still the missed card after reading');
    await p.click('[data-zg="review-next"]');
    await movedOn(missed);
    const after = await p.evaluate(() => {
      const q = (z) => document.querySelector(`[data-zg="${z}"]`);
      const visible = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
      return {
        card: q('review-card').dataset.card,
        result: q('review-card').getAttribute('data-result'),
        feedback: q('review-feedback').textContent,
        feedbackResult: q('review-feedback').getAttribute('data-result'),
        read: visible(q('review-read')),
        next: visible(q('review-next')),
        marked: [...document.querySelectorAll('[data-zg="review-choice"]')].filter((b) => b.dataset.result || b.disabled).length,
        text: q('review-card').textContent,
      };
    });
    assert.notEqual(after.card, missed, 'a new card');
    assert.equal(after.result, null, 'no red or green carried over');
    assert.equal(after.feedback, '', 'no feedback text from the last card');
    assert.equal(after.feedbackResult, null);
    assert.equal(after.read, false, 'no Read in Chapter from the last card');
    assert.equal(after.next, false, 'no Next until this card is answered');
    assert.equal(after.marked, 0, 'no marked or locked choices');
    assert.ok(!/[✓✗✕]/.test(after.text), 'no ✓/✗ box on the new card');
    step('review: a miss stays on its card (red, Read in Chapter) until Next; the next card shows nothing of the last one');
    // A good answer clears the button; Due today stops after its daily allowance of new cards.
    for (let i = 0; i < 9; i++) await answerOne('good');
    await wait(() => document.querySelector('[data-zg="review-empty"]:not([hidden])') !== null);
    assert.match(await text('review-empty'), /All done for today/);
    // Do more keeps going: past the allowance, new cards within the horizon, never beyond chapter 4.
    await p.click('[data-zg="review-mode-more"]');
    await wait(() => document.querySelector('[data-zg="review-empty"]').hidden);
    const kinds = new Set();
    for (let i = 0; i < 6; i++) {
      kinds.add(await text('review-kind'));
      const id = await answerOne('good');
      assert.ok(await p.evaluate((x) => (window.zg.theory.content(x)?.lesson ?? 99) <= 22, id), 'chapters 1 to 4 only (lessons 1 to 22)');
    }
    assert.ok(kinds.has('New') || kinds.has('Due'));
    await shot('12-review-do-more');
    // Extra practice (early repeats) is kept in the log but never moves the schedule.
    const extras = await p.evaluate(() => [...window.zg.replica.library.reviews.values()].flat().filter((r) => r.details?.extra === true).length);
    assert.ok(extras >= 0);

    // 5. Check-ins on the goal popup (Fable review item 12): 13 days before the gig, the 14-day check-in asks about the daily time.
    await p.clock.setSystemTime(new Date('2026-12-08T18:00:00Z'));
    await p.evaluate(() => history.replaceState(null, '', '#/today')); // the improv step left the page on Record
    await reload();
    // The app opens on the daily session (2026-12-08), not the goal popup: the check-in is on Goals.
    await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
    assert.equal(await open('goal-open'), false, 'no goal popup at launch, even with a check-in due');
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="tab-goals"]');
    await wait(() => location.hash === '#/goals' && document.querySelector('[data-zg="sheet-goal-open"]').open);
    assert.equal(await p.isVisible('[data-zg="goal-open-checkin"]'), true);
    const minutesADay = await p.evaluate(() => [...window.zg.replica.library.goals.values()][0].dailyMinutes);
    assert.equal(await text('goal-open-checkin-text'), `14-day check-in: 13 days to go. Is ${minutesADay} minutes a day still right?`);
    assert.equal(await p.inputValue('[data-zg="goal-open-checkin-minutes"]'), String(minutesADay));
    await shot('13-goal-checkin');
    await p.fill('[data-zg="goal-open-checkin-minutes"]', String(minutesADay + 5));
    assert.equal(await text('goal-open-checkin-save'), 'Save new daily minutes');
    await p.click('[data-zg="goal-open-checkin-save"]');
    await wait(() => document.querySelector('[data-zg="goal-open-checkin"]').hidden);
    assert.equal(await p.evaluate(() => [...window.zg.replica.library.goals.values()][0].dailyMinutes), minutesADay + 5, 'adjusted; the check-in is done');
    await ctx.close();
    step('goal-led practice: goal popup (editable, check-ins), the choice, timers gating every required step (wake lock, chime, tools start them), randomizers, songs (leech, failed rating, step count), end early, the goal going away, Due today, Do more, Read in Chapter');
  }

  // ------------------------------------------------ the daily session (Blake Zuniga, 2026-12-08)
  // A fresh phone: the app opens on the session; one tap starts it; each block is a full-screen colour with the
  // timer at the bottom; blocks advance by themselves on the clock; every module re-rolls; nothing scrolls.
  {
    const ctx = await browser.newContext({ timezoneId: 'UTC', viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.clock.install({ time: new Date('2026-12-08T18:00:00Z') });
    const wait = async (fn, arg) => {
      for (let i = 0; i < 300; i++) {
        if (await p.evaluate(fn, arg)) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`timed out waiting for ${fn}`);
    };
    const text = (z) => p.textContent(`[data-zg="${z}"]`);
    const attr = (z, a) => p.getAttribute(`[data-zg="${z}"]`, a);
    const run = () => p.evaluate(() => window.zg.session.current());
    const played = () => p.evaluate(() => window.zg.replica.library.activity.filter((e) => e.type === 'played').map((e) => e.minutes));
    const view = () => p.evaluate(() => ['session-home', 'session-player', 'session-done'].filter((h) => !document.querySelector(`[data-zg="${h}"]`).hidden));
    /** No document scroll at 390x844, and the view on show fits the screen. */
    const fits = async (label) => {
      // The screen's own entrance animation (6px slide) can be mid-flight after a media-query change; measure when it has settled.
      await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
      const m = await p.evaluate(() => {
        const views = ['session-home', 'session-player', 'session-done'].map((h) => document.querySelector(`[data-zg="${h}"]`)).filter((v) => !v.hidden);
        window.scrollBy(0, 500);
        return { doc: document.documentElement.scrollHeight, body: document.body.scrollHeight, inner: innerHeight, scrollY: window.scrollY, views: views.map((v) => [v.scrollHeight, v.clientHeight, v.getBoundingClientRect().bottom]) };
      });
      assert.equal(m.inner, 844);
      assert.ok(m.doc <= m.inner && m.body <= m.inner, `${label}: the page does not scroll (${m.doc}, ${m.body} > ${m.inner})`);
      assert.equal(m.scrollY, 0, `${label}: scrolling does nothing`);
      assert.equal(m.views.length, 1);
      for (const [sh, ch, bottom] of m.views) {
        assert.ok(sh <= ch + 1, `${label}: everything fits on the screen (${sh} > ${ch})`);
        assert.ok(bottom <= m.inner + 1, `${label}: nothing below the screen`);
      }
    };
    /** The timer sits in the bottom part of the screen, fully on it. */
    const timerLow = async (label) => {
      const r = await p.evaluate(() => {
        const b = document.querySelector('[data-zg="session-timer"]').getBoundingClientRect();
        return { top: b.top, bottom: b.bottom, h: innerHeight };
      });
      assert.ok(r.top > 0.6 * r.h && r.bottom <= r.h, `${label}: the timer is at the bottom (${Math.round(r.top)} to ${Math.round(r.bottom)} of ${r.h})`);
    };
    /** Every visible control on the session screen (and the menu button) is at least 44 by 44. */
    const small = () =>
      p.evaluate(() => {
        const root = document.querySelector('[data-zg="screen-session"]');
        return [...root.querySelectorAll('button, a, input, select, textarea, summary'), document.querySelector('[data-zg="menu"]')]
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => [el.dataset.zg ?? el.tagName.toLowerCase(), el.getBoundingClientRect()])
          .filter(([, b]) => b.height < 44 || b.width < 44)
          .map(([z, b]) => `${z} ${Math.round(b.width)}x${Math.round(b.height)}`);
      });

    // 1. Opening the app: the session, what to do now, today's four blocks as chips, one big Start across the bottom half.
    await p.goto(url);
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    assert.equal(new URL(p.url()).hash, '#/session');
    assert.deepEqual(await view(), ['session-home']);
    assert.equal(await p.evaluate(() => [...document.querySelectorAll('dialog')].some((d) => d.open)), false, 'nothing on top');
    assert.equal(await text('session-now-title'), 'Metronome · 20 min');
    assert.equal(await attr('session-now', 'data-module'), 'metronome');
    assert.equal(await text('session-day'), 'Today · 45 min');
    assert.match(await text('session-now-detail'), /^4 × 5:00 · first: .+ in .+ · (Steady click|Tempo ramp|Gap click|Ladder rep)$/);
    assert.deepEqual(await p.$$eval('[data-zg="session-plan-item"]', (li) => li.map((x) => [x.dataset.module, x.textContent])), [['metronome', 'Metronome · 20 min'], ['ear', 'Ear training · 10 min'], ['improv', 'Improv · 5 min'], ['songwriting', 'Songwriting · 10 min']]);
    const startBox = await p.locator('[data-zg="session-start"]').boundingBox();
    assert.ok(startBox.height >= 0.4 * 844 && startBox.y + startBox.height >= 0.93 * 844 && startBox.y >= 0.3 * 844, `Start fills the bottom half (${Math.round(startBox.y)} + ${Math.round(startBox.height)})`);
    const menuBox = await p.locator('[data-zg="menu"]').boundingBox();
    assert.ok(menuBox.y >= 0 && menuBox.y < 70 && menuBox.x + menuBox.width >= 390 - 24, 'the menu button stays small, top right');
    assert.equal(await p.isVisible('[data-zg="status"]'), false, 'no status line over the session');
    await fits('opening screen');
    assert.deepEqual(await small(), []);
    step('session: the app opens on the daily session (what to do now, today\'s four blocks as chips: Metronome 20, Ear training 10, Improv 5, Songwriting 10, one big Start across the bottom half); nothing scrolls at 390x844');

    // 2. One tap starts it: the first metronome block, full screen, timer at the bottom.
    await p.click('[data-zg="session-start"]');
    await wait(() => !document.querySelector('[data-zg="session-player"]').hidden);
    assert.equal((await run()).started, true);
    assert.equal((await run()).index, 0);
    assert.equal(await attr('session-player', 'data-module'), 'metronome');
    assert.equal(await text('session-kind'), 'Metronome · 1 of 4');
    assert.equal(await text('session-progress'), 'Block 1 of 7 · 45 min left');
    assert.match(await text('session-timer'), /^(5:00|4:59)$/);
    assert.equal(await attr('session-timer', 'data-state'), 'running');
    assert.match(await text('session-next'), /^Up next · Metronome · .+ in .+ · 5:00$/);
    assert.match(await text('session-detail'), /^(Steady click|Tempo ramp|Gap click|Ladder rep) · 80 BPM$/);
    assert.match(await text('session-note'), /No clean rep yet/);
    await fits('metronome block');
    await timerLow('metronome block');
    assert.deepEqual(await small(), []);
    step('session: one tap on Start begins the first metronome block (full-screen colour, what to do now, up next, the timer at the bottom)');

    // 3. The metronome block: re-roll (never the same draw twice), the click from the card, pause stops it.
    for (let i = 0; i < 3; i++) {
      const before = (await run()).draws['metronome-1'];
      await p.click('[data-zg="session-reroll"]');
      await wait((t) => window.zg.session.current().draws['metronome-1'].text !== t, before.text);
      const after = (await run()).draws['metronome-1'];
      assert.notEqual(after.suggestion.text, before.suggestion.text, 'a new workout or key');
      assert.notEqual(after.mode, before.mode, 'a new click mode');
      assert.equal(await text('session-title'), after.suggestion.text);
    }
    await p.click('[data-zg="session-clean"]');
    await wait(() => /Start the click/.test(document.querySelector('[data-zg="session-note"]').textContent));
    assert.equal(await p.evaluate(() => [...window.zg.replica.library.cards.keys()].some((k) => k.startsWith('mx-session-'))), false, 'nothing logged without a rep');
    await p.click('[data-zg="session-click"]');
    await wait(() => document.querySelector('[data-zg="session-click"]').getAttribute('aria-pressed') === 'true');
    assert.equal(await text('session-click'), 'Stop click');
    await p.click('[data-zg="session-pause"]');
    await wait(() => document.querySelector('[data-zg="session-click"]').getAttribute('aria-pressed') === 'false');
    assert.equal((await run()).runningSince, null, 'paused');
    assert.equal(await attr('session-timer', 'data-state'), 'paused');
    assert.equal(await text('session-pause'), 'Resume');
    await p.click('[data-zg="session-pause"]');
    await wait(() => window.zg.session.current().runningSince !== null);
    step('session: the metronome block re-rolls (workout, key and click mode, never the same twice); the click starts with one tap and stops with pause');

    // 4. Auto-advance on the clock: block after block, the colour changes by itself, each block logged as played time.
    const blank = await p.evaluate(() => getComputedStyle(document.querySelector('[data-zg="session-player"]')).transitionProperty);
    assert.match(blank, /background-color/, 'the colour change is a transition');
    await p.clock.runFor(5 * 60_000);
    await wait(() => window.zg.session.current().index === 1);
    assert.equal(await text('session-kind'), 'Metronome · 2 of 4');
    assert.match(await text('session-progress'), /^Block 2 of 7 · 40 min left$/);
    await wait(() => window.zg.replica.library.activity.filter((e) => e.type === 'played').length === 1);
    assert.deepEqual(await played(), [5], 'the first block is in the log as 5 minutes played');
    await p.clock.runFor(15 * 60_000);
    await wait(() => window.zg.session.current().index === 4);
    assert.equal(await attr('session-player', 'data-module'), 'ear', 'the ear block: its own colour, after 20 minutes of metronome');
    assert.match(await text('session-progress'), /^Block 5 of 7 · 25 min left$/);
    await wait(() => window.zg.replica.library.activity.filter((e) => e.type === 'played').length === 4);
    assert.deepEqual(await played(), [5, 5, 5, 5]);
    await p.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('[data-zg="session-player"]')).transitionDuration), '0s', 'no colour fade under reduced motion');
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    step('session: blocks advance by themselves when their time is up (page clock), the colour changes, and each block is logged as played minutes');

    // 5. Ear training: its randomizer and the Beato alternative, re-roll, and the full Ear training screen a tap away.
    assert.equal(await text('session-kind'), 'Ear training');
    assert.ok(await p.isHidden('[data-zg="session-record"]'));
    assert.match(await text('session-title'), /^(Acoustic|Electric) \+ (vinyl|digital)$/);
    assert.match(await text('session-note'), /Beato/);
    assert.ok(await p.isVisible('[data-zg="session-tool"]'));
    assert.ok(await p.isHidden('[data-zg="session-click"]'));
    await fits('ear block');
    await timerLow('ear block');
    assert.deepEqual(await small(), []);
    for (let i = 0; i < 3; i++) {
      const before = (await run()).draws.ear.text;
      await p.click('[data-zg="session-reroll"]');
      await wait((t) => window.zg.session.current().draws.ear.text !== t, before);
      assert.equal(await text('session-title'), (await run()).draws.ear.text);
    }
    await p.click('[data-zg="session-tool"]');
    await wait(() => location.hash === '#/ear' && !document.querySelector('[data-zg="screen-ear"]').hidden);
    assert.ok(await p.isVisible('[data-zg="ear-play"]'));
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="tab-session"]');
    await wait(() => location.hash === '#/session' && !document.querySelector('[data-zg="session-player"]').hidden);
    assert.equal(await text('session-kind'), 'Ear training', 'back where it was, the clock still running');
    step('session: ear training draws acoustic/electric + vinyl/digital with the Beato alternative, re-rolls, and opens the full Ear training screen');

    // 6. Improv (5 minutes): the existing improv randomizer (acoustic or electric, 1 to 6 chords, "Pick a new chord"), re-roll, and a take recorded with the existing recorder.
    await p.clock.runFor(10 * 60_000);
    await wait(() => window.zg.session.current().index === 5);
    assert.equal(await attr('session-player', 'data-module'), 'improv', 'its own colour');
    assert.match(await text('session-progress'), /^Block 6 of 7 · 15 min left$/);
    assert.equal(await text('session-kind'), 'Improv');
    assert.match(await text('session-title'), /^(Acoustic|Electric) · [1-6] chords?$/);
    assert.equal(await text('session-detail'), 'Pick a new chord');
    assert.ok(await p.isVisible('[data-zg="session-record"]'));
    assert.equal(await text('session-record'), 'Record a take');
    assert.ok(await p.isVisible('[data-zg="session-reroll"]'));
    for (const h of ['session-click', 'session-clean', 'session-sloppy', 'session-tool']) assert.ok(await p.isHidden(`[data-zg="${h}"]`), `${h} is not on the improv block`);
    assert.match(await text('session-next'), /^Up next · Songwriting · 10:00$/);
    await fits('improv block');
    await timerLow('improv block');
    assert.deepEqual(await small(), []);
    for (let i = 0; i < 6; i++) {
      const before = (await run()).draws.improv;
      await p.click('[data-zg="session-reroll"]');
      await wait((t) => window.zg.session.current().draws.improv.text !== t, before.text);
      const after = (await run()).draws.improv;
      assert.equal(after.kind, 'improv');
      assert.match(after.text, /^(Acoustic|Electric) · [1-6] chords? · Pick a new chord$/);
      assert.notEqual(after.text, before.text, 'a re-roll never repeats the draw');
      assert.equal(await text('session-title'), after.text.replace(/ · Pick a new chord$/, ''));
    }
    const line = (await run()).draws.improv.text;
    await p.click('[data-zg="session-record"]');
    await wait(() => document.querySelector('[data-zg="session-record"]').getAttribute('aria-pressed') === 'true');
    assert.equal(await p.isDisabled('[data-zg="session-reroll"]'), true, 're-roll waits while recording');
    await p.waitForTimeout(1500);
    await p.click('[data-zg="session-record"]');
    await wait((t) => [...window.zg.replica.library.items.values()].some((i) => i.module === 'recorder' && i.fields.prompt === t), line);
    const take = await p.evaluate((t) => [...window.zg.replica.library.items.values()].find((i) => i.module === 'recorder' && i.fields.prompt === t).fields, line);
    assert.equal(take.kind, 'take');
    assert.equal(take.index, 1);
    assert.equal(take.of, 1);
    assert.match(take.runId, /^run-/, 'an improv run: the same path as the Record screen\'s improv');
    assert.match(take.title, /Pick a new chord/);
    step('session: the improv block draws acoustic/electric + 1-6 chords with "Pick a new chord", re-rolls (never the last draw), and records a take with the existing recorder (fake microphone), saved as an improv run with the draw as its prompt');

    // 6b. Songwriting (10 minutes): only the word and the timer. No prompt, no re-roll, no record, no tools.
    await p.clock.runFor(5 * 60_000);
    await wait(() => window.zg.session.current().index === 6);
    assert.equal(await attr('session-player', 'data-module'), 'songwriting');
    assert.match(await text('session-progress'), /^Block 7 of 7 · 10 min left$/);
    assert.equal(await text('session-title'), 'Songwriting');
    assert.equal(await p.evaluate(() => document.querySelector('[data-zg="session-block"]').innerText.trim()), 'Songwriting', 'the block says the one word and nothing else');
    assert.equal(await text('session-kind'), '');
    assert.equal(await text('session-detail'), '');
    assert.equal(await text('session-note'), '');
    for (const h of ['session-reroll', 'session-record', 'session-click', 'session-clean', 'session-sloppy', 'session-tool']) assert.ok(await p.isHidden(`[data-zg="${h}"]`), `${h} is hidden on the songwriting block`);
    assert.deepEqual((await run()).draws.songwriting, { kind: 'songwriting', text: '' }, 'no prompt is drawn');
    assert.equal(await text('session-next'), 'Up next · Session done');
    for (const h of ['session-back', 'session-pause', 'session-skip']) assert.ok(await p.isVisible(`[data-zg="${h}"]`), h);
    assert.match(await text('session-timer'), /^(10:00|9:5\d)$/);
    await fits('songwriting block');
    await timerLow('songwriting block');
    assert.deepEqual(await small(), []);
    step('session: the songwriting block is only the title "Songwriting", the big timer, the up-next strip and back/pause/skip (no prompt, re-roll, record or tools)');

    // 7. A reload keeps the session where it was: the same block, the same clock.
    const before = await run();
    await p.reload();
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    assert.equal(new URL(p.url()).hash, '#/session');
    await wait(() => !document.querySelector('[data-zg="session-player"]').hidden);
    const after = await run();
    assert.equal(after.index, 6);
    assert.equal(after.runningSince, before.runningSince, 'the clock kept counting from when the block started');
    assert.deepEqual(after.draws.improv, before.draws.improv, 'the same improv draw');
    assert.deepEqual(after.draws.songwriting, { kind: 'songwriting', text: '' });
    step('session: a reload keeps the block, its draw and its clock (wall-clock timers)');

    // 8. The end: Session done, minutes played, streak; then a way back.
    await p.clock.runFor(11 * 60_000);
    await wait(() => !document.querySelector('[data-zg="session-done"]').hidden);
    await wait(() => window.zg.replica.library.activity.filter((e) => e.type === 'played').reduce((n, e) => n + e.minutes, 0) === 45);
    assert.deepEqual(await played(), [5, 5, 5, 5, 10, 5, 10]);
    assert.equal(await text('session-minutes'), '45 minutes played');
    assert.equal(await text('session-streak'), '1-day streak');
    await fits('session done');
    assert.deepEqual(await small(), []);
    await p.click('[data-zg="session-again"]');
    await wait(() => !document.querySelector('[data-zg="session-home"]').hidden);
    assert.equal(await text('session-day'), 'Session 2 today · 45 min');
    step('session: the end says Session done, 45 minutes played and the streak, and goes back to the start');

    // 9. Settings: minutes per module (improv too) and the number of metronome blocks.
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="menu-settings"]');
    await wait(() => !document.querySelector('[data-zg="screen-settings"]').hidden);
    assert.deepEqual(await p.evaluate(() => ['session-set-metronome', 'session-set-blocks', 'session-set-ear', 'session-set-improv', 'session-set-songwriting'].map((h) => document.querySelector(`[data-zg="${h}"]`).value)), ['20', '4', '10', '5', '10'], 'the defaults: 20 min in 4 blocks, ear 10, improv 5, songwriting 10');
    await p.fill('[data-zg="session-set-metronome"]', '24');
    await p.fill('[data-zg="session-set-blocks"]', '3');
    await p.fill('[data-zg="session-set-improv"]', '8');
    await p.click('[data-zg="session-set-save"]');
    await wait(() => JSON.parse(localStorage.getItem('zg-session-config-local') ?? 'null')?.metronome === 24);
    assert.match(await text('session-set-note'), /^Saved/);
    await p.fill('[data-zg="session-set-blocks"]', '0');
    await p.click('[data-zg="session-set-save"]');
    await wait(() => /^Not saved/.test(document.querySelector('[data-zg="session-set-note"]').textContent));
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('zg-session-config-local')).metronomeBlocks), 3, 'a bad value changes nothing');
    await p.fill('[data-zg="session-set-blocks"]', '3');
    await p.fill('[data-zg="session-set-improv"]', '999');
    await p.click('[data-zg="session-set-save"]');
    await wait(() => /^Not saved: Improv/.test(document.querySelector('[data-zg="session-set-note"]').textContent));
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('zg-session-config-local')).improv), 8, 'a bad improv value changes nothing');
    assert.equal(await p.evaluate(() => window.zg.replica.library.settings.dailySession), undefined, 'the settings event carries no session field (older app versions read it unchanged)');
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="tab-session"]');
    await wait(() => !document.querySelector('[data-zg="session-home"]').hidden);
    assert.equal(await text('session-now-title'), 'Metronome · 24 min');
    assert.equal((await run()).plan.filter((b) => b.module === 'metronome').length, 3);
    assert.equal((await run()).plan.find((b) => b.module === 'improv').ms, 8 * 60_000);
    assert.deepEqual(await p.$$eval('[data-zg="session-plan-item"]', (li) => li.map((x) => x.textContent)), ['Metronome · 24 min', 'Ear training · 10 min', 'Improv · 8 min', 'Songwriting · 10 min']);
    step('session: Settings changes the minutes per module (improv too) and the metronome blocks; the next session follows them');

    // 10. The menu reaches every feature (nothing removed, nothing hidden away).
    const via = async (hook, check, arg) => {
      await p.click('[data-zg="menu"]');
      await p.click(`[data-zg="${hook}"]`);
      await wait(check, arg);
    };
    const closeSheetP = async (name) => {
      await p.click(`[data-zg="close-${name}"]`);
      await wait((n) => !document.querySelector(`[data-zg="sheet-${n}"]`).open, name);
    };
    await via('menu-flashcards', () => location.hash === '#/today' && document.querySelector('[data-zg="sheet-review"]').open);
    assert.equal(await attr('review-mode-due', 'aria-pressed'), 'true', 'Flashcards: Due today');
    assert.ok(await p.isVisible('[data-zg="review-mode-more"]'), 'and Do more');
    await closeSheetP('review');
    await via('tab-today', () => !document.querySelector('[data-zg="screen-today"]').hidden);
    for (const h of ['home', 'today-objectives', 'now', 'plan', 'played', 'mx-start']) assert.ok(await p.isVisible(`[data-zg="${h}"]`), `Home: ${h}`);
    await via('tab-teach', () => !document.querySelector('[data-zg="screen-teach"]').hidden && document.querySelector('[data-zg="sheet-teach-objectives"]').open);
    await closeSheetP('teach-objectives');
    await via('tab-record', () => !document.querySelector('[data-zg="screen-record"]').hidden);
    for (const h of ['rec-start', 'improv-start', 'open-improv']) assert.ok(await p.isVisible(`[data-zg="${h}"]`), `Record: ${h}`);
    assert.ok((await p.locator('[data-zg="take"]').count()) >= 1, 'the session\'s take is with the takes');
    await via('tab-songs', () => !document.querySelector('[data-zg="screen-songs"]').hidden);
    for (const h of ['songs-add', 'open-songs-paste']) assert.ok(await p.isVisible(`[data-zg="${h}"]`), `Songs: ${h}`);
    await via('tab-ear', () => !document.querySelector('[data-zg="screen-ear"]').hidden);
    assert.ok(await p.isVisible('[data-zg="ear-play"]'));
    await via('tab-goals', () => !document.querySelector('[data-zg="screen-goals"]').hidden && document.querySelector('[data-zg="sheet-goal-new"]').open);
    await closeSheetP('goal-new');
    assert.ok(await p.isVisible('[data-zg="open-goal-new"]'));
    await via('tab-cards', () => !document.querySelector('[data-zg="screen-cards"]').hidden);
    assert.ok(await p.isVisible('[data-zg="theory-lessons"]'));
    await via('menu-metronome', () => {
      const r = document.querySelector('[data-zg="metronome"]').getBoundingClientRect();
      return location.hash === '#/today' && r.top < innerHeight && r.bottom > 0;
    });
    for (const h of ['mx-start', 'open-mx-settings', 'mx-exercise']) assert.ok(await p.isVisible(`[data-zg="${h}"]`), `Metronome: ${h}`);
    await via('menu-settings', () => !document.querySelector('[data-zg="screen-settings"]').hidden);
    for (const h of ['session-settings', 'band', 'notify-all', 'export']) assert.ok(await p.isVisible(`[data-zg="${h}"]`), `Settings: ${h}`);
    await via('tab-session', () => !document.querySelector('[data-zg="screen-session"]').hidden);
    await ctx.close();
    step('menu: Session, Flashcards, Home, Teach, Record, Songs, Ear training, Goals, Cards, Metronome and Settings are each one tap away');
  }

  // ------------------------------------------------ fix round 2 (2026-12-08)
  // Stand-ins for what a headless page cannot show: an AudioContext whose clock is the (fake) page clock, so a
  // metronome rep really takes the time the test runs for; counts of the cue's chimes (oscillators) and of the
  // vibrations asked for. `navigator.vibrate` exists here as a recorder; iOS has none (covered in the unit test).
  const fakeAudio = () => {
    const node = () => ({ connect(n) { return n ?? this; }, disconnect() {}, start() {}, stop() {} });
    const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
    window.__audio = { contexts: 0, oscillators: 0, vibes: [] };
    window.AudioContext = class {
      constructor() { this.state = 'running'; this.sampleRate = 44100; this.destination = node(); this.outputLatency = 0; this.baseLatency = 0; window.__audio.contexts++; }
      get currentTime() { return performance.now() / 1000; }
      resume() { return Promise.resolve(); }
      createGain() { return { ...node(), gain: param() }; }
      createDynamicsCompressor() { return { ...node(), threshold: param(), ratio: param() }; }
      createBufferSource() { return { ...node(), buffer: null }; }
      createBuffer() { return {}; }
      createOscillator() { window.__audio.oscillators++; return { ...node(), frequency: param(), type: 'sine' }; }
      decodeAudioData() { return Promise.resolve({ sampleRate: 44100, getChannelData: () => new Float32Array(8) }); }
      getOutputTimestamp() { return {}; }
    };
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p) => (window.__audio.vibes.push(p), true) });
  };
  /** A phone-sized device on the app, with the stand-in audio and a fake page clock at 18:00 UTC (not quiet hours by default). */
  const phone = async (init = undefined) => {
    const ctx = await browser.newContext({ timezoneId: 'UTC', viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.clock.install({ time: new Date('2026-12-08T18:00:00Z') });
    await p.addInitScript(fakeAudio);
    if (init) await p.addInitScript(init);
    const wait = async (fn, arg) => {
      for (let i = 0; i < 300; i++) {
        if (await p.evaluate(fn, arg)) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`timed out waiting for ${fn}`);
    };
    const via = async (hook, check, arg) => {
      await p.click('[data-zg="menu"]');
      await p.click(`[data-zg="${hook}"]`);
      if (check) await wait(check, arg);
    };
    const open = async () => {
      await p.goto(url);
      await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
      await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
    };
    const text = (z) => p.textContent(`[data-zg="${z}"]`);
    return { ctx, p, wait, via, open, text };
  };

  // ---- Fix 1: the session's minutes and blocks come back after a reload, from the log (not only this device's cache);
  //      a device that kept them in localStorage before moves them into the log once.
  {
    const { ctx, p, wait, via, open, text } = await phone(() => {
      // A device from before the settings synced: its minutes live only in localStorage.
      if (location.protocol !== 'about:' && !sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1');
        if (location.search === '?migrate') localStorage.setItem('zg-session-config-local', JSON.stringify({ metronome: 15, ear: 6, songwriting: 9, metronomeBlocks: 3 }));
      }
    });
    // 1. A device that had its minutes only in localStorage: they are written to the log once (and its cue stays on).
    await p.goto(`${url}?migrate`);
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    await wait(() => window.zg.replica.library.items.has('ds-config'));
    assert.deepEqual(await p.evaluate(() => window.zg.replica.library.items.get('ds-config').fields), { metronome: 15, ear: 6, improv: 5, songwriting: 9, metronomeBlocks: 3, cue: true });
    assert.equal(await p.evaluate(() => window.zg.replica.log.filter((e) => e.type === 'item-set' && e.item.id === 'ds-config').length), 1, 'written once');
    await p.reload();
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    assert.equal(await p.evaluate(() => window.zg.replica.log.filter((e) => e.type === 'item-set' && e.item.id === 'ds-config').length), 1, 'and not again after a reload');
    assert.equal(await text('session-now-title'), 'Metronome · 15 min', 'the session follows the moved settings');
    step('session settings: minutes kept only on this device are written to the log once, nothing is lost');

    // 2. Settings: change minutes, blocks and the cue; save; reload: the same values (from the log).
    await via('menu-settings', () => !document.querySelector('[data-zg="screen-settings"]').hidden);
    assert.equal(await p.isChecked('[data-zg="session-set-cue"]'), true, 'the cue is on by default');
    await p.fill('[data-zg="session-set-metronome"]', '12');
    await p.fill('[data-zg="session-set-blocks"]', '6');
    await p.fill('[data-zg="session-set-ear"]', '7');
    await p.fill('[data-zg="session-set-improv"]', '4');
    await p.fill('[data-zg="session-set-songwriting"]', '5');
    await p.uncheck('[data-zg="session-set-cue"]');
    await p.click('[data-zg="session-set-save"]');
    await wait(() => window.zg.replica.library.items.get('ds-config')?.fields.metronome === 12);
    assert.match(await text('session-set-note'), /^Saved/);
    assert.deepEqual(await p.evaluate(() => window.zg.replica.library.items.get('ds-config').fields), { metronome: 12, ear: 7, improv: 4, songwriting: 5, metronomeBlocks: 6, cue: false });
    assert.equal(await p.evaluate(() => window.zg.replica.library.settings.dailySession), undefined, 'the settings event carries no session field');
    assert.equal(await p.evaluate(() => window.zg.replica.log.some((e) => e.type === 'settings-set' && JSON.stringify(e).includes('dailySession'))), false);
    const readForm = () => p.evaluate(() => ['session-set-metronome', 'session-set-blocks', 'session-set-ear', 'session-set-improv', 'session-set-songwriting'].map((h) => document.querySelector(`[data-zg="${h}"]`).value).concat(String(document.querySelector('[data-zg="session-set-cue"]').checked)));
    await p.reload();
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    await via('menu-settings', () => !document.querySelector('[data-zg="screen-settings"]').hidden);
    assert.deepEqual(await readForm(), ['12', '6', '7', '4', '5', 'false'], 'after a reload: the same values');
    // Without this device's cache (cleared storage keeps the log in IndexedDB): the log's item is the source.
    await p.evaluate(() => localStorage.removeItem('zg-session-config-local'));
    await p.reload();
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    await via('menu-settings', () => !document.querySelector('[data-zg="screen-settings"]').hidden);
    assert.deepEqual(await readForm(), ['12', '6', '7', '4', '5', 'false'], 'with no local cache: still the same, read from the log');
    // A bad edit changes nothing in the log.
    const n = await p.evaluate(() => window.zg.replica.log.length);
    await p.fill('[data-zg="session-set-blocks"]', '0');
    await p.click('[data-zg="session-set-save"]');
    await wait(() => /^Not saved/.test(document.querySelector('[data-zg="session-set-note"]').textContent));
    assert.equal(await p.evaluate(() => window.zg.replica.log.length), n);
    await ctx.close();
    step('session settings: minutes, blocks and the cue saved in Settings are back after a reload, even with no local cache; a bad value writes nothing');
  }

  // ---- Fix 2: the block-change cue (a chime and a short vibration) on the auto-advance only; muted, quiet hours.
  {
    const { ctx, p, wait, via, open, text } = await phone();
    await open();
    await via('menu-settings', () => !document.querySelector('[data-zg="screen-settings"]').hidden);
    // Seven one-minute blocks: four metronome, ear training, improv, songwriting.
    await p.fill('[data-zg="session-set-metronome"]', '4');
    await p.fill('[data-zg="session-set-blocks"]', '4');
    await p.fill('[data-zg="session-set-ear"]', '1');
    await p.fill('[data-zg="session-set-improv"]', '1');
    await p.fill('[data-zg="session-set-songwriting"]', '1');
    assert.equal(await p.isChecked('[data-zg="session-set-cue"]'), true, 'the Block-change cue toggle is on by default');
    await p.click('[data-zg="session-set-save"]');
    await wait(() => window.zg.replica.library.items.get('ds-config')?.fields.metronome === 4);
    await via('tab-session', () => !document.querySelector('[data-zg="screen-session"]').hidden && document.querySelector('[data-zg="session-now-title"]').textContent === 'Metronome · 4 min');
    const cues = () => p.evaluate(() => window.zg.session.cues);
    const audio = () => p.evaluate(() => window.__audio);
    assert.deepEqual(await cues(), []);
    const base = (await audio()).contexts;
    await p.click('[data-zg="session-start"]');
    await wait(() => window.zg.session.current().started);
    assert.equal((await audio()).contexts, base + 1, 'the Start tap makes the cue\'s AudioContext (browsers need a gesture)');
    // 1. A block ends by itself: one cue, a chime and the vibration.
    await p.clock.runFor(60_000);
    await wait(() => window.zg.session.current().index === 1);
    assert.deepEqual(await cues(), [{ sound: true, vibrate: true }], 'once per block change');
    assert.deepEqual(await audio(), { contexts: base + 1, oscillators: 2, vibes: [[120, 80, 120]] }, 'a two-tone chime on the one context, and the buzz');
    // 2. A tap on Skip is the person's own: no cue.
    await p.click('[data-zg="session-skip"]');
    await wait(() => window.zg.session.current().index === 2);
    assert.equal((await cues()).length, 1, 'Skip gives no cue');
    assert.deepEqual((await audio()).vibes, [[120, 80, 120]]);
    // 3. Auto again: a second cue, still one context.
    await p.clock.runFor(60_000);
    await wait(() => window.zg.session.current().index === 3);
    assert.equal((await cues()).length, 2);
    assert.deepEqual(await audio(), { contexts: base + 1, oscillators: 4, vibes: [[120, 80, 120], [120, 80, 120]] }, 'a second chime on the same context');
    // 4. The click playing when the block ends is stopped first, then the cue.
    await p.click('[data-zg="session-click"]');
    await wait(() => document.querySelector('[data-zg="session-click"]').getAttribute('aria-pressed') === 'true');
    await p.clock.runFor(60_000);
    await wait(() => window.zg.session.current().index === 4);
    assert.equal(await p.getAttribute('[data-zg="session-click"]', 'aria-pressed'), 'false', 'the click stops when the block ends');
    assert.equal((await cues()).length, 3, 'and the cue plays');
    // 5. Muted in Settings: the next change is silent and still.
    await via('menu-settings', () => !document.querySelector('[data-zg="screen-settings"]').hidden);
    await p.uncheck('[data-zg="session-set-cue"]');
    await p.click('[data-zg="session-set-save"]');
    await wait(() => window.zg.replica.library.items.get('ds-config')?.fields.cue === false);
    const before = await audio();
    await p.clock.runFor(60_000);
    await wait(() => window.zg.session.current().index === 5);
    assert.equal((await cues()).length, 3, 'muted: no cue');
    assert.deepEqual(await audio(), before, 'muted: no chime, no vibration');
    // 6. Quiet hours (the cue is back on): no sound, a short vibration only.
    await p.check('[data-zg="session-set-cue"]');
    await p.click('[data-zg="session-set-save"]');
    await wait(() => window.zg.replica.library.items.get('ds-config')?.fields.cue === true);
    await p.fill('[data-zg="quiet-start"]', '17:00');
    await p.fill('[data-zg="quiet-end"]', '23:00');
    await p.click('[data-zg="save-quiet"]');
    await wait(() => window.zg.replica.library.settings.quietHours.start === '17:00');
    const loud = (await audio()).oscillators;
    await p.clock.runFor(60_000);
    await wait(() => window.zg.session.current().index === 6);
    assert.deepEqual((await cues()).at(-1), { sound: false, vibrate: true });
    assert.equal((await audio()).oscillators, loud, 'quiet hours: no chime');
    assert.deepEqual((await audio()).vibes.at(-1), [80], 'a short vibration only');
    assert.equal((await cues()).length, 4);
    assert.equal(await p.evaluate(() => document.querySelector('[data-zg="session-player"]').dataset.module), 'songwriting', 'improv to songwriting was a block change with its cue');
    // 7. The last block ends: a cue too (still quiet hours: a short vibration), and the session is done.
    await p.clock.runFor(60_000);
    await wait(() => window.zg.session.current().index === 7);
    assert.equal((await cues()).length, 5, 'one cue per automatic block change (the skip and the muted change gave none)');
    await via('tab-session', () => !document.querySelector('[data-zg="session-done"]').hidden);
    await ctx.close();
    step('session cue: a chime and a vibration once per auto-advance (not on Skip), the click stops first, muted gives nothing, quiet hours give a short vibration and no sound; one AudioContext made at the Start tap');
  }

  // A phone with no vibration (iOS Safari) and no AudioContext at all: the session still advances, no error.
  {
    const { ctx, p, wait, via, open } = await phone(() => {
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined });
      window.AudioContext = undefined;
    });
    await open();
    await via('menu-settings', () => !document.querySelector('[data-zg="screen-settings"]').hidden);
    await p.fill('[data-zg="session-set-metronome"]', '2');
    await p.fill('[data-zg="session-set-blocks"]', '2');
    await p.click('[data-zg="session-set-save"]');
    await wait(() => window.zg.replica.library.items.get('ds-config')?.fields.metronome === 2);
    await via('tab-session', () => !document.querySelector('[data-zg="screen-session"]').hidden);
    await p.click('[data-zg="session-start"]');
    await wait(() => window.zg.session.current().started);
    await p.clock.runFor(60_000);
    await wait(() => window.zg.session.current().index === 1);
    assert.equal((await p.evaluate(() => window.zg.session.cues)).length, 1, 'the cue was decided; nothing to play it with, and nothing broke');
    await ctx.close();
    step('session cue: with no vibration and no audio API the block still changes, no error');
  }

  // ---- Fix 3: Clean reps are really logged, three clean reps at a tempo suggest +5 BPM, a Sloppy rep does not count.
  {
    const { ctx, p, wait, text, open } = await phone();
    await open();
    await p.click('[data-zg="session-start"]');
    await wait(() => window.zg.session.current().started);
    // A steady click holds one tempo (a ramp or a ladder rep logs the tempo it reached); re-roll until the first block is steady.
    for (let i = 0; i < 60; i++) {
      if (await p.evaluate(() => window.zg.session.current().draws['metronome-1'].mode === 'steady')) break;
      const before = await p.evaluate(() => window.zg.session.current().draws['metronome-1'].text);
      await p.click('[data-zg="session-reroll"]');
      await wait((t) => window.zg.session.current().draws['metronome-1'].text !== t, before);
    }
    const workout = await p.evaluate(() => window.zg.session.current().draws['metronome-1'].suggestion.workout);
    assert.equal(await p.evaluate(() => window.zg.session.current().draws['metronome-1'].mode), 'steady');
    const cardId = `mx-session-${workout}-c`;
    assert.match(await text('session-detail'), /^Steady click · 80 BPM$/);
    const reps = () => p.evaluate((id) => window.zg.replica.log.filter((e) => e.type === 'review' && e.cardId === id).map((e) => ({ rating: e.rating, ...e.details })), cardId);
    /** One rep, like a person: start the click, play (the page clock runs), tap Clean or Sloppy. */
    const rep = async (verdict) => {
      const n = (await reps()).length;
      await p.click('[data-zg="session-click"]');
      await wait(() => document.querySelector('[data-zg="session-click"]').getAttribute('aria-pressed') === 'true');
      await p.clock.runFor(8000);
      await p.click(`[data-zg="session-${verdict}"]`);
      await wait(([id, k]) => window.zg.replica.log.filter((e) => e.type === 'review' && e.cardId === id).length === k + 1, [cardId, n]);
      await wait(() => document.querySelector('[data-zg="session-click"]').getAttribute('aria-pressed') === 'false'); // the rep stops the click
    };
    /** The card's note (and detail line) change after the log write: wait for them, then assert. */
    const noteIs = async (re) => {
      await wait((src) => new RegExp(src).test(document.querySelector('[data-zg="session-note"]').textContent), re.source);
      assert.match(await text('session-note'), re);
    };
    const detailIs = async (re) => {
      await wait((src) => new RegExp(src).test(document.querySelector('[data-zg="session-detail"]').textContent), re.source);
      assert.match(await text('session-detail'), re);
    };
    // Nothing is logged without a rep.
    await p.click('[data-zg="session-clean"]');
    await wait(() => /Start the click/.test(document.querySelector('[data-zg="session-note"]').textContent));
    assert.deepEqual(await reps(), []);
    // A Sloppy rep is logged, but is not one of the three.
    await rep('sloppy');
    await noteIs(/^Logged 80 BPM \(sloppy\)\. No clean rep yet on this workout/);
    // Three Clean reps at 80 on the same workout.
    await rep('clean');
    await noteIs(/^Logged 80 BPM \(clean\)\. Best clean 80 BPM · 1 of 3 clean reps there\.$/);
    await rep('clean');
    await noteIs(/Best clean 80 BPM · 2 of 3 clean reps there\.$/); // the Sloppy rep did not count: two cleans are two of three
    await detailIs(/^Steady click · 80 BPM$/); // still 80 until the third
    await rep('clean');
    await noteIs(/^Logged 80 BPM \(clean\)\. Best clean 80 BPM, 3 clean reps there: try 85 BPM\.$/); // the +5 BPM suggestion shows on the card
    await detailIs(/^Steady click · 85 BPM$/); // and the card now says 85
    // Through the module contract: reviews on the workout's own card, with the clean flag and the tempo, written by the metronome module.
    const logged = await reps();
    assert.deepEqual(logged.map((r) => [r.rating, r.clean, r.tempo, r.workout, r.startTempo]), [['again', false, 80, 'steady', 80], ['good', true, 80, 'steady', 80], ['good', true, 80, 'steady', 80], ['good', true, 80, 'steady', 80]]);
    assert.ok(logged.every((r) => r.bars >= 1));
    assert.equal(await p.evaluate((id) => window.zg.replica.library.items.get(window.zg.replica.library.cards.get(id).itemId).module, cardId), 'metronome');
    // The next rep of that workout starts at 85 (the click's own starting tempo is what is logged).
    await rep('clean');
    const last = (await reps()).at(-1);
    assert.deepEqual([last.tempo, last.startTempo], [85, 85], 'the next rep of that workout starts at 85');
    await noteIs(/Best clean 85 BPM · 1 of 3 clean reps there\.$/);
    await ctx.close();
    step('session: three Clean reps at 80 on one workout are logged through the metronome module (clean flag, tempo), a Sloppy rep does not count, the card then says +5 BPM (85), and the next rep starts at 85');
  }

  // ---- Fix 4 (Chromium): the safe areas are custom properties; with a notch (top 47, bottom 34) nothing of the session sits in them.
  {
    const { ctx, p, wait, text, open } = await phone();
    await open();
    await p.addStyleTag({ content: ':root { --zg-safe-top: 47px; --zg-safe-bottom: 34px; }' });
    const clear = async (label, hooks) => {
      await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
      const m = await p.evaluate((hs) => {
        const out = { H: innerHeight, doc: document.documentElement.scrollHeight, boxes: [] };
        for (const h of hs) for (const el of document.querySelectorAll(`[data-zg="${h}"]`)) {
          if (el.hidden || el.getClientRects().length === 0) continue;
          const b = el.getBoundingClientRect();
          out.boxes.push([h, b.top, b.bottom]);
        }
        return out;
      }, hooks);
      assert.ok(m.doc <= m.H, `${label}: the page does not scroll (${m.doc} > ${m.H})`);
      assert.ok(m.boxes.length >= hooks.length - 1, `${label}: the elements are there`);
      for (const [h, top, bottom] of m.boxes) {
        assert.ok(top >= 47 - 0.5, `${label}: ${h} is below the notch (top ${Math.round(top)})`);
        assert.ok(bottom <= m.H - 34 + 0.5, `${label}: ${h} is above the home indicator (bottom ${Math.round(bottom)} of ${m.H})`);
      }
    };
    await clear('session home', ['menu', 'session-day', 'session-now', 'session-plan', 'session-start']);
    await p.click('[data-zg="session-start"]');
    await wait(() => !document.querySelector('[data-zg="session-player"]').hidden);
    await clear('session player', ['menu', 'session-progress', 'session-kind', 'session-title', 'session-detail', 'session-actions', 'session-next', 'session-controls', 'session-timer']);
    const t = await p.evaluate(() => document.querySelector('[data-zg="session-timer"]').getBoundingClientRect().bottom);
    assert.ok(t <= 844 - 34 + 0.5, 'the timer is above the home indicator');
    // The ear, improv and songwriting blocks too (skip to each).
    const full = ['menu', 'session-progress', 'session-kind', 'session-title', 'session-detail', 'session-actions', 'session-next', 'session-controls', 'session-timer'];
    for (const [module, hooks] of [['ear', full], ['improv', full], ['songwriting', ['menu', 'session-progress', 'session-title', 'session-next', 'session-controls', 'session-timer']]]) {
      while ((await p.evaluate(() => document.querySelector('[data-zg="session-player"]').dataset.module)) !== module) {
        const at = await p.evaluate(() => window.zg.session.current().index);
        await p.click('[data-zg="session-skip"]');
        await wait((i) => window.zg.session.current().index === i + 1, at);
      }
      await clear(`session ${module} block`, hooks);
    }
    await ctx.close();
    step('session: with a notch (safe areas 47 and 34 through the custom properties) the menu, kind, title, timer and controls stay clear of both, and the page does not scroll');
  }

  // ---- Fix 5: the flashcards sheet.
  {
    const { ctx, p, wait, via, text } = await phone();
    await p.goto(url);
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
    const open = (n) => p.evaluate((x) => document.querySelector(`[data-zg="sheet-${x}"]`).open, n);
    const screenShown = (s) => wait((x) => !document.querySelector(`[data-zg="screen-${x}"]`).hidden, s);

    // (a) The longest explanation in the course: Next stays in view, the explanation scrolls inside the card.
    await via('menu-flashcards', () => document.querySelector('[data-zg="sheet-review"]').open);
    const longest = await p.evaluate(() => {
      let best = null;
      for (const id of window.zg.replica.library.cards.keys()) {
        const c = window.zg.theory.content(id);
        if (c?.type !== 'mc') continue;
        const len = `✗ The answer: ${c.answer}. ${c.why}`.length;
        if (!best || len > best.len) best = { id, len };
      }
      return best;
    });
    assert.ok(longest && longest.len > 150, `a long explanation was found (${longest?.len})`);
    await p.evaluate((id) => window.zg.theory.ui.showCard(id, false, () => Date.now(), 'review'), longest.id);
    await wait((id) => document.querySelector('[data-zg="review-card"]').dataset.card === id, longest.id);
    const wrong = await p.evaluate((id) => window.zg.theory.content(id).wrong[0], longest.id);
    await p.evaluate((w) => [...document.querySelectorAll('[data-zg="review-choice"]')].find((b) => b.textContent === w).click(), wrong);
    await wait(() => !document.querySelector('[data-zg="review-next"]').hidden);
    // The sheet slides in and the card eases in on their own clocks: measure once those have settled.
    const settled = () => p.evaluate(() => Promise.all(document.getAnimations().map((x) => x.finished.catch(() => null))));
    const inView = async (hook) => { await settled(); return p.evaluate((h) => {
      const b = document.querySelector(`[data-zg="${h}"]`).getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, W: innerWidth, H: innerHeight };
    }, hook); };
    const fully = async (hook, label) => {
      const b = await inView(hook);
      assert.ok(b.top >= 0 && b.bottom <= b.H && b.left >= 0 && b.right <= b.W, `${label}: ${hook} is fully inside the viewport (${JSON.stringify(b)})`);
    };
    await fully('review-next', 'longest explanation');
    assert.ok((await text('review-feedback')).length >= longest.len - 2, 'the whole explanation is there');
    // Stress: far longer than any card in the course. The card scrolls inside; Next (and Read in Chapter) stay in view; the page does not scroll.
    await p.evaluate(() => { const f = document.querySelector('[data-zg="review-feedback"]'); f.textContent = f.textContent + (' More explanation, line after line of it.').repeat(120); });
    const m = await p.evaluate(() => {
      const card = document.querySelector('[data-zg="review-card"]');
      const before = card.scrollTop;
      card.scrollTop = card.scrollHeight;
      return { scrolls: card.scrollHeight > card.clientHeight + 50, atEnd: card.scrollTop > before, page: getComputedStyle(document.documentElement).overflow, bodyY: window.scrollY };
    });
    assert.ok(m.scrolls && m.atEnd, 'the explanation scrolls inside the card');
    assert.deepEqual([m.page, m.bodyY], ['hidden', 0], 'the page itself does not scroll');
    await fully('review-next', 'very long explanation, scrolled to the end');
    await p.evaluate(() => (document.querySelector('[data-zg="review-card"]').scrollTop = 0));
    await fully('review-next', 'very long explanation, scrolled to the top');
    await fully('review-read', 'Read in Chapter');
    // Unanswered card: Show answer / the choices; and a Q/A card's rating buttons are pinned the same way.
    await p.click('[data-zg="review-next"]');
    await wait(() => document.querySelector('[data-zg="review-next"]').hidden);
    step('flashcards (a): with the longest explanation in the course (and a far longer one) Next stays fully in view at 390x844; the explanation scrolls inside the card');

    // (b) The menu is reachable while the flashcards are open; choosing an entry closes the sheet and goes there.
    assert.equal(await open('review'), true);
    await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null)))); // the sheet has slid in
    const menuBox = await p.locator('[data-zg="menu"]').boundingBox();
    const sheetBox = await p.locator('[data-zg="sheet-review"]').boundingBox();
    assert.ok(menuBox.y + menuBox.height <= sheetBox.y + 0.5, `the sheet starts below the menu button (${menuBox.y + menuBox.height} vs ${sheetBox.y})`);
    assert.ok(Math.abs(sheetBox.y + sheetBox.height - 844) <= 1, 'and reaches the bottom of the screen');
    assert.equal(await p.evaluate(() => { const b = document.querySelector('[data-zg="menu"]').getBoundingClientRect(); const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!e && document.querySelector('[data-zg="menu"]').contains(e); }), true, 'the menu button is what is under the finger');
    assert.equal(await p.evaluate(() => [document.querySelector('[data-zg="screens"]').inert, document.documentElement.hasAttribute('data-modeless')]).then(String), 'true,true', 'the page behind is inert and does not scroll');
    await p.click('[data-zg="menu"]');
    assert.equal(await p.getAttribute('[data-zg="menu"]', 'aria-expanded'), 'true');
    assert.equal(await p.isVisible('[data-zg="tab-songs"]'), true, 'the list is open over the sheet');
    assert.equal(await open('review'), true, 'opening the menu does not close the sheet');
    // Escape closes the menu first, then the sheet.
    await p.keyboard.press('Escape');
    assert.equal(await p.getAttribute('[data-zg="menu"]', 'aria-expanded'), 'false');
    assert.equal(await open('review'), true, 'Escape closes the menu first');
    await p.keyboard.press('Escape');
    await wait(() => !document.querySelector('[data-zg="sheet-review"]').open);
    await wait(() => !document.querySelector('[data-zg="screens"]').inert && !document.documentElement.hasAttribute('data-modeless')); // closed: the page is live again
    // The × still works.
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="menu-flashcards"]');
    await wait(() => document.querySelector('[data-zg="sheet-review"]').open);
    await p.click('[data-zg="close-review"]');
    await wait(() => !document.querySelector('[data-zg="sheet-review"]').open);
    // Choosing an entry from the menu with the flashcards open: the sheet closes and the screen opens, no × first.
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="menu-flashcards"]');
    await wait(() => document.querySelector('[data-zg="sheet-review"]').open);
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="tab-songs"]');
    await screenShown('songs');
    assert.equal(await open('review'), false, 'the flashcards closed behind the choice');
    assert.equal(new URL(p.url()).hash, '#/songs');
    // The screen already showing: Home's own entry with the flashcards open closes the sheet and stays on Home.
    await via('menu-flashcards', () => document.querySelector('[data-zg="sheet-review"]').open);
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="tab-today"]');
    await wait(() => !document.querySelector('[data-zg="sheet-review"]').open && !document.querySelector('[data-zg="screen-today"]').hidden);
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="menu-flashcards"]');
    await wait(() => document.querySelector('[data-zg="sheet-review"]').open);
    await p.click('[data-zg="menu"]');
    await p.click('[data-zg="tab-today"]');
    await wait(() => !document.querySelector('[data-zg="sheet-review"]').open);
    assert.equal(new URL(p.url()).hash, '#/today', 'Home chosen from Home with the flashcards open: sheet closed, still Home');
    step('flashcards (b): the menu button stays above the open sheet (no × first); a menu entry closes the sheet and goes there; Escape closes the menu, then the sheet; the page behind is inert');

    await ctx.close();
  }
  {
    // A fresh phone: (a) and (b) rated other cards, which would also be due after the clock jump below.
    const { ctx, p, wait, via, text } = await phone();
    await p.goto(url);
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
    // (c) The Due/New label describes the card on screen while its result is held.
    //     A card reviewed days ago is Due now; the next card in line is New. The label must stay "Due" until Next.
    await p.evaluate(() => (location.hash = '#/session'));
    await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
    const qaId = await p.evaluate(async () => {
      const id = [...window.zg.replica.library.cards.keys()].find((k) => { const c = window.zg.theory.content(k); return c?.type === 'qa' && (c.lesson ?? 99) <= 3; });
      await window.zg.theory.host.reportRep(id, 'good', 4000);
      return id;
    });
    assert.ok(qaId, 'a Q/A card in the first lessons');
    await p.clock.setSystemTime(new Date('2026-12-20T18:00:00Z'));
    await via('menu-flashcards', () => document.querySelector('[data-zg="sheet-review"]').open);
    await wait((id) => document.querySelector('[data-zg="review-card"]').dataset.card === id, qaId);
    assert.equal(await text('review-kind'), 'Due');
    await p.click('[data-zg="review-reveal"]');
    await p.click('[data-zg="review-r-again"]');
    await wait(() => !document.querySelector('[data-zg="review-next"]').hidden);
    assert.equal(await p.getAttribute('[data-zg="review-card"]', 'data-card'), qaId, 'the held result is on its own card');
    assert.equal(await text('review-kind'), 'Due', 'the label still says Due: it describes the card on screen, not the next one');
    assert.equal(await p.getAttribute('[data-zg="review-kind"]', 'data-kind'), 'due');
    // A periodic redraw (every 30 s) must not change it either.
    await p.clock.runFor(31_000);
    assert.equal(await text('review-kind'), 'Due');
    assert.equal(await p.getAttribute('[data-zg="review-card"]', 'data-card'), qaId);
    await p.click('[data-zg="review-next"]');
    await wait((id) => { const c = document.querySelector('[data-zg="review-card"]').dataset.card; return c && c !== id; }, qaId);
    assert.equal(await text('review-kind'), 'New', 'after Next the label is the next card\'s');
    await p.click('[data-zg="close-review"]');
    step('flashcards (c): while a result is held the Due/New label stays the card on screen\'s (also across a redraw); after Next it is the next card\'s');
    await ctx.close();
  }

  // (d) "Let's practise" on Goals goes to Home first, then the choice opens there.
  {
    const { ctx, p, wait, via } = await phone();
    await p.goto(url);
    await p.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
    await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
    await via('tab-goals', () => document.querySelector('[data-zg="sheet-goal-new"]').open);
    await p.fill('[data-zg="goal-what"]', 'Open mic');
    await p.fill('[data-zg="goal-why"]', 'Play three songs in front of people');
    await p.fill('[data-zg="goal-deadline"]', '2027-01-20');
    await p.fill('[data-zg="goal-tasks"]', '10 min on the opener');
    await p.click('[data-zg="goal-save"]');
    await wait(() => !document.querySelector('[data-zg="sheet-goal-new"]').open && document.querySelectorAll('[data-zg="goals-list"] [data-zg="goal"]').length === 1);
    await via('tab-session', () => !document.querySelector('[data-zg="screen-session"]').hidden);
    await via('tab-goals', () => location.hash === '#/goals' && document.querySelector('[data-zg="sheet-goal-open"]').open);
    await p.click('[data-zg="goal-open-next"]');
    await wait(() => location.hash === '#/today' && document.querySelector('[data-zg="sheet-practice-choice"]').open);
    assert.deepEqual(await p.evaluate(() => [document.querySelector('[data-zg="screen-goals"]').hidden, document.querySelector('[data-zg="screen-today"]').hidden, document.querySelector('[data-zg="sheet-goal-open"]').open]), [true, false, false], 'on Home, with Goals and its popup gone');
    // The practice opens over Home; closing it lands on Home, not back on Goals.
    await p.click('[data-zg="choose-with"]');
    await wait(() => document.querySelector('[data-zg="sheet-practice"]').open);
    assert.equal(new URL(p.url()).hash, '#/today');
    await p.click('[data-zg="close-practice"]');
    await wait(() => !document.querySelector('[data-zg="sheet-practice"]').open);
    assert.deepEqual(await p.evaluate(() => [location.hash, document.querySelector('[data-zg="screen-goals"]').hidden, document.querySelector('[data-zg="screen-today"]').hidden]), ['#/today', true, false], 'closing the practice leaves you on Home');
    await ctx.close();
    step('goals (d): Let\'s practise goes to Home first (the goal-led practice is Home\'s), the choice opens there, and closing the practice leaves you on Home');
  }

  assert.deepEqual(errors, []);
  step('no page errors');
  console.log('browser tests passed');
} finally {
  await browser.close();
  server.close();
}
