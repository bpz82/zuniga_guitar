// The daily session in WebKit with an iPhone profile (Playwright's WebKit is the closest thing to iOS Safari that runs
// here). Fix rounds 2 and 3, 2026-12-08 (round 3: 7 blocks, an improv block, songwriting as a timer only). Run with `npm run test:webkit` (builds the test-hooks app, then runs this).
//
// It covers what an iPhone shows: the session's home, a one-tap start, the player's blocks, the re-roll, auto-advance
// on the clock, no scrolling at the device's 390x844, the timer at the bottom, the menu above the flashcards sheet,
// the safe areas (a notch: top 47, bottom 34), the 44-by-44 touch targets, and the block-change cue with no vibration
// (iOS Safari has none).
//
// What it can NOT do, and why:
//  - The microphone: WebKit has no fake-microphone flags, so the improv block's "Record a take" is NOT exercised
//    here (Chromium's suite records a take). Only that the button is there and big enough is checked.
//  - Real safe areas: WebKit emulation gives env(safe-area-inset-*) no value. The session CSS reads them through the
//    custom properties --zg-safe-top/-bottom/-left/-right, and this test sets those on :root to a notch.
//  - Real sound: whether the chime is audible on a phone is for a person to hear. The test checks that the cue was
//    decided once per block change and that nothing threw.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import assert from 'node:assert/strict';

const { webkit, devices } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.webp': 'image/webp' };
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

const step = (name) => console.log(`ok - ${name}`);
const browser = await webkit.launch();
// An iPhone 14 (touch, mobile, its user agent), at the screen's size: the 390x664 of the profile is what Safari's
// own chrome leaves; the home-screen app gets the whole 390x844.
const iphone = { ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, timezoneId: 'UTC', locale: 'en-US' };
const context = await browser.newContext(iphone);
const page = await context.newPage();
// A stand-in AudioContext whose clock is the (fake) page clock, so a click and a chime need no sound card (a headless WebKit
// may have none). NOT iOS's own audio: whether it plays there is for a person to hear. No `navigator.vibrate` is defined: iOS has none.
await page.addInitScript(() => {
  const node = () => ({ connect(n) { return n ?? this; }, disconnect() {}, start() {}, stop() {} });
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
  window.AudioContext = class {
    constructor() { this.state = 'running'; this.sampleRate = 44100; this.destination = node(); this.outputLatency = 0; this.baseLatency = 0; }
    get currentTime() { return performance.now() / 1000; }
    resume() { return Promise.resolve(); }
    createGain() { return { ...node(), gain: param() }; }
    createDynamicsCompressor() { return { ...node(), threshold: param(), ratio: param() }; }
    createBufferSource() { return { ...node(), buffer: null }; }
    createBuffer() { return {}; }
    createOscillator() { return { ...node(), frequency: param(), type: 'sine' }; }
    decodeAudioData() { return Promise.resolve({ sampleRate: 44100, getChannelData: () => new Float32Array(8) }); }
    getOutputTimestamp() { return {}; }
  };
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.clock.install({ time: new Date('2026-12-08T18:00:00Z') });
const W = iphone.viewport.width;
const H = iphone.viewport.height;

const wait = async (fn, arg) => {
  for (let i = 0; i < 300; i++) {
    if (await page.evaluate(fn, arg)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${fn}`);
};
const text = (z) => page.textContent(`[data-zg="${z}"]`);
const attr = (z, a) => page.getAttribute(`[data-zg="${z}"]`, a);
const tap = (z) => page.tap(`[data-zg="${z}"]`);
const run = () => page.evaluate(() => window.zg.session.current());
const settled = () => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
/** The page does not scroll, and the view on show fits the screen. */
const fits = async (label) => {
  await settled();
  const m = await page.evaluate(() => {
    const views = ['session-home', 'session-player', 'session-done'].map((h) => document.querySelector(`[data-zg="${h}"]`)).filter((v) => !v.hidden);
    window.scrollBy(0, 500);
    return { doc: document.documentElement.scrollHeight, body: document.body.scrollHeight, inner: innerHeight, scrollY: window.scrollY, views: views.map((v) => [v.scrollHeight, v.clientHeight, v.getBoundingClientRect().bottom]) };
  });
  assert.equal(m.inner, H, `${label}: the device's viewport`);
  assert.ok(m.doc <= m.inner && m.body <= m.inner, `${label}: the page does not scroll (${m.doc}, ${m.body} > ${m.inner})`);
  assert.equal(m.scrollY, 0, `${label}: scrolling does nothing`);
  assert.equal(m.views.length, 1);
  for (const [sh, ch, bottom] of m.views) {
    assert.ok(sh <= ch + 1, `${label}: everything fits on the screen (${sh} > ${ch})`);
    assert.ok(bottom <= m.inner + 1, `${label}: nothing below the screen`);
  }
};
/** The timer sits in the bottom part of the screen, fully on it. */
const timerLow = async (label, bottomInset = 0) => {
  const r = await page.evaluate(() => {
    const b = document.querySelector('[data-zg="session-timer"]').getBoundingClientRect();
    return { top: b.top, bottom: b.bottom, h: innerHeight };
  });
  assert.ok(r.top > 0.6 * r.h && r.bottom <= r.h - bottomInset + 0.5, `${label}: the timer is at the bottom (${Math.round(r.top)} to ${Math.round(r.bottom)} of ${r.h})`);
};
/** Every visible control on the session screen (and the menu button) is at least 44 by 44. */
const small = () =>
  page.evaluate(() => {
    const root = document.querySelector('[data-zg="screen-session"]');
    return [...root.querySelectorAll('button, a, input, select, textarea, summary'), document.querySelector('[data-zg="menu"]')]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => [el.dataset.zg ?? el.tagName.toLowerCase(), el.getBoundingClientRect()])
      .filter(([, b]) => b.height < 44 || b.width < 44)
      .map(([z, b]) => `${z} ${Math.round(b.width)}x${Math.round(b.height)}`);
  });
/** Nothing of these elements sits in the top `top` px or the bottom `bottom` px (the notch and the home indicator). */
const clear = async (label, hooks, top, bottom) => {
  await settled();
  const m = await page.evaluate((hs) => {
    const boxes = [];
    for (const h of hs) for (const el of document.querySelectorAll(`[data-zg="${h}"]`)) {
      if (el.hidden || el.getClientRects().length === 0) continue;
      const b = el.getBoundingClientRect();
      boxes.push([h, b.top, b.bottom]);
    }
    return { H: innerHeight, doc: document.documentElement.scrollHeight, boxes };
  }, hooks);
  assert.ok(m.doc <= m.H, `${label}: the page does not scroll`);
  assert.ok(m.boxes.length >= hooks.length - 1, `${label}: the elements are there`);
  for (const [h, t, b] of m.boxes) {
    assert.ok(t >= top - 0.5, `${label}: ${h} is below the top ${top}px (top ${Math.round(t)})`);
    assert.ok(b <= m.H - bottom + 0.5, `${label}: ${h} is above the bottom ${bottom}px (bottom ${Math.round(b)} of ${m.H})`);
  }
};

try {
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('[data-zg="status"]').textContent.includes('Ready'));
  await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
  assert.match(await page.evaluate(() => navigator.userAgent), /iPhone/, 'an iPhone profile');
  // (WebKit on Linux reports maxTouchPoints 0 even with hasTouch; the touch events and the coarse pointer are what the layout reacts to.)
  assert.equal(await page.evaluate(() => 'ontouchstart' in window && matchMedia('(pointer: coarse)').matches), true, 'touch');
  assert.equal(await page.evaluate(() => typeof navigator.vibrate), 'undefined', 'WebKit (like iOS Safari) has no vibrate');
  assert.equal(await page.evaluate(() => CSS.supports('height', '100dvh')), true, 'dvh units');

  // 1. The opening screen.
  assert.equal(new URL(page.url()).hash, '#/session');
  assert.equal(await text('session-now-title'), 'Metronome · 20 min');
  assert.equal(await text('session-day'), 'Today · 45 min');
  assert.deepEqual(await page.$$eval('[data-zg="session-plan-item"]', (li) => li.map((x) => x.textContent)), ['Metronome · 20 min', 'Ear training · 10 min', 'Improv · 5 min', 'Songwriting · 10 min']);
  const startBox = await page.locator('[data-zg="session-start"]').boundingBox();
  // (The same bounds as the Chromium suite: WebKit's text metrics make the top card a little shorter, so Start begins a little higher.)
  assert.ok(startBox.y >= H * 0.3 && startBox.height >= H * 0.4 && startBox.y + startBox.height >= H * 0.93, `one big Start across the bottom half (${Math.round(startBox.y)} + ${Math.round(startBox.height)})`);
  assert.deepEqual(await small(), [], 'touch targets of 44x44 or more');
  await fits('session home');
  step('webkit: the session opens (what to do now, today\'s four blocks as chips, one big Start), nothing scrolls at 390x844, every control is 44x44 or more');

  // 2. One tap starts it.
  await tap('session-start');
  await wait(() => !document.querySelector('[data-zg="session-player"]').hidden);
  assert.equal(await attr('session-player', 'data-module'), 'metronome');
  assert.equal(await text('session-kind'), 'Metronome · 1 of 4');
  assert.equal(await text('session-progress'), 'Block 1 of 7 · 45 min left');
  assert.match(await text('session-timer'), /^(5:00|4:59)$/);
  assert.equal(await attr('session-timer', 'data-state'), 'running');
  assert.match(await text('session-next'), /^Up next · Metronome · .+ in .+ · 5:00$/);
  assert.equal(await attr('session-pause', 'aria-pressed'), 'false');
  assert.deepEqual(await small(), []);
  await fits('session player');
  await timerLow('session player');
  step('webkit: one tap starts the first metronome block; the timer runs at the bottom; nothing scrolls');

  // 3. Re-roll never repeats; pause and resume (aria-pressed); the click toggles.
  for (let i = 0; i < 3; i++) {
    const before = (await run()).draws['metronome-1'].text;
    await tap('session-reroll');
    await wait((t) => window.zg.session.current().draws['metronome-1'].text !== t, before);
    assert.equal(await text('session-title'), (await run()).draws['metronome-1'].suggestion.text);
  }
  await tap('session-pause');
  await wait(() => window.zg.session.current().runningSince === null);
  assert.equal(await attr('session-pause', 'aria-pressed'), 'true');
  assert.equal(await text('session-pause'), 'Resume');
  assert.equal(await attr('session-timer', 'data-state'), 'paused');
  await tap('session-pause');
  await wait(() => window.zg.session.current().runningSince !== null);
  assert.equal(await attr('session-click', 'aria-pressed'), 'false');
  await tap('session-click');
  await wait(() => document.querySelector('[data-zg="session-click"]').getAttribute('aria-pressed') === 'true');
  assert.equal(await text('session-click'), 'Stop click');
  await tap('session-click');
  await wait(() => document.querySelector('[data-zg="session-click"]').getAttribute('aria-pressed') === 'false');
  await fits('session player after taps');
  step('webkit: the metronome block re-rolls (never the same twice), pauses and resumes (aria-pressed), and the click starts and stops with a tap');

  // 4. Auto-advance on the clock: the next block starts by itself; one cue per change, and no vibrate to call.
  await page.clock.runFor(5 * 60_000);
  await wait(() => window.zg.session.current().index === 1);
  assert.equal(await text('session-kind'), 'Metronome · 2 of 4');
  assert.equal((await page.evaluate(() => window.zg.session.cues)).length, 1, 'one cue for the one block change (a skip or a re-roll gives none)');
  await page.clock.runFor(15 * 60_000);
  await wait(() => window.zg.session.current().index === 4);
  assert.equal(await attr('session-player', 'data-module'), 'ear', 'the ear block: its own colour, after 20 minutes of metronome');
  assert.equal((await page.evaluate(() => window.zg.session.cues)).length, 4, 'four changes so far (three between metronome blocks, then ear training), each cued once');
  assert.equal(await text('session-kind'), 'Ear training');
  assert.ok(await page.isVisible('[data-zg="session-tool"]'));
  assert.ok(await page.isHidden('[data-zg="session-click"]'));
  assert.deepEqual(await small(), []);
  await fits('ear block');
  await timerLow('ear block');
  // Ear training re-rolls too.
  const earBefore = (await run()).draws.ear.text;
  await tap('session-reroll');
  await wait((t) => window.zg.session.current().draws.ear.text !== t, earBefore);
  await page.clock.runFor(10 * 60_000);
  await wait(() => window.zg.session.current().index === 5);
  assert.equal(await attr('session-player', 'data-module'), 'improv', 'the improv block: its own colour, after ear training');
  assert.equal(await text('session-progress'), 'Block 6 of 7 · 15 min left');
  assert.equal(await text('session-kind'), 'Improv');
  assert.match(await text('session-title'), /^(Acoustic|Electric) · [1-6] chords?$/);
  assert.equal(await text('session-detail'), 'Pick a new chord');
  assert.ok(await page.isVisible('[data-zg="session-record"]'));
  assert.equal(await text('session-record'), 'Record a take');
  assert.equal(await attr('session-record', 'aria-pressed'), 'false');
  const rec = await page.locator('[data-zg="session-record"]').boundingBox();
  assert.ok(rec.width >= 44 && rec.height >= 44, 'the record button is a touch target');
  // The microphone step is skipped in WebKit (no fake-microphone flags): the recording itself is Chromium's test.
  for (let i = 0; i < 4; i++) {
    const before = (await run()).draws.improv.text;
    await tap('session-reroll');
    await wait((t) => window.zg.session.current().draws.improv.text !== t, before);
    const after = (await run()).draws.improv;
    assert.match(after.text, /^(Acoustic|Electric) · [1-6] chords? · Pick a new chord$/);
    assert.notEqual(after.text, before, 'a re-roll never repeats the draw');
  }
  assert.deepEqual(await small(), []);
  await fits('improv block');
  await timerLow('improv block');
  await page.clock.runFor(5 * 60_000);
  await wait(() => window.zg.session.current().index === 6);
  assert.equal(await attr('session-player', 'data-module'), 'songwriting');
  assert.equal(await text('session-title'), 'Songwriting');
  assert.equal(await page.evaluate(() => document.querySelector('[data-zg="session-block"]').innerText.trim()), 'Songwriting', 'only the word: no prompt, no sentence');
  for (const h of ['session-reroll', 'session-record', 'session-click', 'session-clean', 'session-sloppy', 'session-tool']) assert.ok(await page.isHidden(`[data-zg="${h}"]`), `${h} is hidden on the songwriting block`);
  assert.equal(await text('session-next'), 'Up next · Session done');
  assert.deepEqual(await small(), []);
  await fits('songwriting block');
  await timerLow('songwriting block');
  assert.equal((await page.evaluate(() => window.zg.session.cues)).length, 6, 'six automatic block changes so far (four metronome blocks, ear training, improv), each cued once');
  assert.deepEqual(await page.evaluate(() => window.zg.session.cues.every((c) => c.sound === true && c.vibrate === true)), true);
  step('webkit: blocks advance by themselves on the clock (metronome x4 = 20 min, ear 10, improv 5, songwriting 10), each with its colour and one cue; improv re-rolls; songwriting is the word and the timer only; the microphone recording is skipped here (no fake microphone in WebKit)');

  // 5. The end, then back to the start.
  await page.clock.runFor(10 * 60_000);
  await wait(() => !document.querySelector('[data-zg="session-done"]').hidden);
  assert.equal(await text('session-minutes'), '45 minutes played');
  assert.equal(await text('session-streak'), '1-day streak');
  await fits('session done');
  await tap('session-again');
  await wait(() => !document.querySelector('[data-zg="session-home"]').hidden);
  assert.equal(await text('session-day'), 'Session 2 today · 45 min');
  step('webkit: Session done, 45 minutes played and the streak, then back to the start');

  // 6. Safe areas: WebKit emulation has none, so the custom properties are set to a notch. Nothing of the session may sit in it.
  await page.addStyleTag({ content: ':root { --zg-safe-top: 47px; --zg-safe-bottom: 34px; }' });
  await clear('session home (notch)', ['menu', 'session-day', 'session-now', 'session-plan', 'session-start'], 47, 34);
  await tap('session-start');
  await wait(() => !document.querySelector('[data-zg="session-player"]').hidden);
  await clear('session player (notch)', ['menu', 'session-progress', 'session-kind', 'session-title', 'session-detail', 'session-actions', 'session-next', 'session-controls', 'session-timer'], 47, 34);
  await fits('session player (notch)');
  await timerLow('session player (notch)', 34);
  assert.deepEqual(await small(), [], 'still 44x44 with the notch');
  // The ear, improv and songwriting blocks in the notch too (skip to each).
  const full = ['menu', 'session-progress', 'session-kind', 'session-title', 'session-detail', 'session-actions', 'session-next', 'session-controls', 'session-timer'];
  for (const [module, hooks] of [['ear', full], ['improv', full], ['songwriting', ['menu', 'session-progress', 'session-title', 'session-next', 'session-controls', 'session-timer']]]) {
    while ((await attr('session-player', 'data-module')) !== module) {
      const at = (await run()).index;
      await tap('session-skip');
      await wait((i) => window.zg.session.current().index === i + 1, at);
    }
    await clear(`session ${module} block (notch)`, hooks, 47, 34);
    await fits(`session ${module} block (notch)`);
    await timerLow(`session ${module} block (notch)`, 34);
    assert.deepEqual(await small(), [], `${module}: still 44x44 with the notch`);
  }
  step('webkit: with a notch (--zg-safe-top 47px, --zg-safe-bottom 34px) the menu, kind line, title, controls and timer stay out of both, the page still does not scroll, the timer sits above the home indicator');

  // 7. The menu lists every place; Flashcards opens beside the menu (not over it); an entry closes the sheet and goes there.
  await tap('menu');
  assert.equal(await attr('menu', 'aria-expanded'), 'true');
  assert.deepEqual(await page.$$eval('[data-zg="menu-list"] > a', (as) => as.filter((a) => !a.hidden).map((a) => a.dataset.zg)), ['tab-session', 'menu-flashcards', 'tab-today', 'tab-teach', 'tab-record', 'tab-songs', 'tab-ear', 'tab-goals', 'tab-cards', 'menu-metronome', 'menu-settings']);
  assert.equal(await attr('tab-session', 'aria-current'), 'page');
  await tap('menu-flashcards');
  await wait(() => location.hash === '#/today' && document.querySelector('[data-zg="sheet-review"]').open);
  await settled();
  const menuBox = await page.locator('[data-zg="menu"]').boundingBox();
  const sheetBox = await page.locator('[data-zg="sheet-review"]').boundingBox();
  assert.ok(menuBox.y + menuBox.height <= sheetBox.y + 0.5, 'the sheet starts below the menu button');
  assert.equal(await page.evaluate(() => { const b = document.querySelector('[data-zg="menu"]').getBoundingClientRect(); const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!e && document.querySelector('[data-zg="menu"]').contains(e); }), true, 'the menu button is what is under the finger');
  await tap('menu');
  await tap('tab-songs');
  await wait(() => !document.querySelector('[data-zg="screen-songs"]').hidden && !document.querySelector('[data-zg="sheet-review"]').open);
  await tap('menu');
  await tap('tab-session');
  await wait(() => !document.querySelector('[data-zg="screen-session"]').hidden);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('dialog')].filter((d) => d.open).length), 0, 'no sheet left open');
  step('webkit: the menu lists Session, Flashcards, Home, Teach, Record, Songs, Ear training, Goals, Cards, Metronome and Settings; the flashcards sheet leaves the menu usable, and a menu entry closes it and goes there');

  assert.deepEqual(errors, []);
  step('webkit: no page errors');
  console.log('webkit session tests passed');
} finally {
  await browser.close();
  server.close();
}
