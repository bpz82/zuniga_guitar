/**
 * The daily session (Blake Zuniga, 2026-12-08): 45 minutes of guitar, no
 * flashcards. Metronome 20 min in 4 random sub-blocks, ear training 10, improv 5,
 * songwriting 10 (a timer only); the other modules randomized with a re-roll that never repeats;
 * +5 BPM after 3 clean reps; wall-clock timers that survive a reload and
 * advance by themselves; each played block logged as a `played` event.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { append, changeSettings, createHost, emptyLog, isQuiet, memoryStore, merge, project, Replica, seededRng, sessionFor, validateBody } from '../src/index.ts';
import type { EventBody, Log, Validation } from '../src/index.ts';
import {
  backBlock,
  BACK_RESTART_MS,
  blockCue,
  blockElapsed,
  blockRemaining,
  checkSessionConfig,
  clickConfig,
  CUE_LATE_MS,
  currentBlock,
  DEFAULT_SESSION,
  drawFor,
  drawPlan,
  isDone,
  isRunning,
  minutesPlayed,
  moduleMinutes,
  newSessionRun,
  nextBlock,
  parseSessionRun,
  pauseSession,
  planSession,
  randomClickMode,
  randomPrompt,
  rerollBlock,
  segmentRecord,
  sessionConfig,
  sessionExercise,
  settle,
  skipBlock,
  startSession,
  streakDays,
  suggestTempo,
  withoutSegment,
} from '../src/daily-session.ts';
import type { Draw, SessionRun } from '../src/daily-session.ts';
import { DEFAULT_CONFIG, validateConfig, WORKOUTS } from '../src/modules/metronome/core.ts';
import { METRONOME_WORKOUTS } from '../src/modules/metronome/randomizer.ts';
import { fromFields, saveSessionConfig, SESSION_CONFIG, SESSION_CONFIG_ITEM, storedSessionConfig, toFields } from '../src/modules/session-config.ts';
import { METRONOME, PREFS_ITEM, savePrefs } from '../src/modules/metronome/practice.ts';
import { card, item, review, device, record } from './helpers.ts';
import { BLAKE_SETTINGS_EVENT } from '../fixtures/blake.ts';
import { PROMPTS } from '../src/modules/songwriting/prompts.ts';
import { IMPROV_CHORDS, IMPROV_GUITARS, IMPROV_INSTRUCTION, randomImprov } from '../src/modules/recorder/randomizer.ts';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 8, 18);
const DAY = '2026-12-08';
const UTC = { timeZone: 'UTC', hour: 4 };
const ctx = (() => {
  let n = 0;
  let t = T0;
  return { device: 'phone', now: () => (t += 1000), newId: () => `e${++n}` };
})();
const ok = (r: Validation<EventBody>): EventBody => {
  if (!r.ok) assert.fail(r.error);
  return r.value;
};
const fresh = (seed = 1, config = DEFAULT_SESSION): SessionRun => newSessionRun(DAY, config, seededRng(seed));
const roundTrip = (r: SessionRun) => parseSessionRun(JSON.parse(JSON.stringify(r)), DAY);

// ------------------------------------------------------------- the plan --

test('defaults: metronome 20 min in 4 blocks of 5, ear training 10, improv 5, songwriting 10; 45 minutes in 7 blocks, in that order; no flashcards', () => {
  assert.deepEqual(DEFAULT_SESSION, { metronome: 20, ear: 10, improv: 5, songwriting: 10, metronomeBlocks: 4, cue: true });
  const plan = planSession(DEFAULT_SESSION);
  assert.deepEqual(plan.map((b) => b.id), ['metronome-1', 'metronome-2', 'metronome-3', 'metronome-4', 'ear', 'improv', 'songwriting']);
  assert.equal(plan.length, 7);
  assert.deepEqual(plan.map((b) => b.ms / MIN), [5, 5, 5, 5, 10, 5, 10]);
  assert.deepEqual(plan.filter((b) => b.module === 'metronome').map((b) => [b.part, b.parts]), [[1, 4], [2, 4], [3, 4], [4, 4]]);
  assert.equal(plan.reduce((s, b) => s + b.ms, 0), 45 * MIN);
  assert.deepEqual(moduleMinutes(plan), [{ module: 'metronome', minutes: 20 }, { module: 'ear', minutes: 10 }, { module: 'improv', minutes: 5 }, { module: 'songwriting', minutes: 10 }]);
  assert.ok(plan.every((b) => ['metronome', 'ear', 'improv', 'songwriting'].includes(b.module)), 'only hands-on guitar modules');
  // With no settings of its own, the session uses the defaults.
  assert.deepEqual(sessionConfig(null), DEFAULT_SESSION);
});

test('settings override: minutes per module, metronome blocks and the cue come from the stored config (a module item), never the settings event', () => {
  assert.deepEqual(sessionConfig({ metronome: 30, ear: 5, songwriting: 15, metronomeBlocks: 3 }), { metronome: 30, ear: 5, improv: 5, songwriting: 15, metronomeBlocks: 3, cue: true }, 'a config saved before the cue and the improv block existed: the cue is on, improv is 5');
  assert.deepEqual(sessionConfig({ metronome: 30, ear: 5, songwriting: 15, metronomeBlocks: 3, cue: false }).cue, false);
  assert.deepEqual(planSession(sessionConfig({ metronome: 30, ear: 5, songwriting: 15, metronomeBlocks: 3 })).map((b) => [b.id, b.ms / MIN]), [['metronome-1', 10], ['metronome-2', 10], ['metronome-3', 10], ['ear', 5], ['improv', 5], ['songwriting', 15]]);
  assert.deepEqual(planSession(sessionConfig({ metronome: 30, ear: 5, improv: 8, songwriting: 15, metronomeBlocks: 3 })).map((b) => [b.id, b.ms / MIN]).slice(3), [['ear', 5], ['improv', 8], ['songwriting', 15]], 'improv minutes are editable');
  // Anything unreadable on the device gives the defaults.
  for (const bad of [null, undefined, 'x', 3, {}, { metronome: 25, ear: 10, songwriting: 10, metronomeBlocks: 0 }, { metronome: 0, ear: 0, improv: 0, songwriting: 0, metronomeBlocks: 5 }, { metronome: 0, ear: 0, improv: 0, songwriting: 0, metronomeBlocks: 5 }, { metronome: 25, ear: 10, songwriting: 10, metronomeBlocks: 5, cue: 'yes' }, { metronome: 25, ear: 10, improv: 'x', songwriting: 10, metronomeBlocks: 5 }, { metronome: 25, ear: 10, improv: 241, songwriting: 10, metronomeBlocks: 5 }]) {
    assert.deepEqual(sessionConfig(bad), DEFAULT_SESSION, JSON.stringify(bad));
  }
});

test('exercise and card ids the session writes to the log are permanent (add or retire, never rename or reuse)', () => {
  // The app makes these the first time a workout's clean rep is logged; once written they key reviews in the log.
  assert.deepEqual(METRONOME_WORKOUTS.map((w) => sessionExercise(w.id)), [
    { id: 'session-two-finger', cardId: 'mx-session-two-finger-c', name: 'Two-finger workout' },
    { id: 'session-double-stop', cardId: 'mx-session-double-stop-c', name: 'Double-stop workout' },
    { id: 'session-rhythm', cardId: 'mx-session-rhythm-c', name: 'Rhythm' },
    { id: 'session-slide', cardId: 'mx-session-slide-c', name: 'Slide' },
    { id: 'session-scales', cardId: 'mx-session-scales-c', name: 'Scales' },
  ]);
});

test('settings event is unchanged: a settings-set carrying a session field is still refused, so older and newer apps read the log the same way', () => {
  assert.ok(validateBody({ type: 'settings-set', settings: { desiredRetention: 0.9, windows: [] } }).ok, 'an old event, as before');
  assert.equal(validateBody({ type: 'settings-set', settings: { desiredRetention: 0.9, windows: [], dailySession: { metronome: 25, ear: 10, songwriting: 10, metronomeBlocks: 5 } } }).ok, false);
  // The Settings form's own check says why, in words.
  assert.deepEqual(checkSessionConfig({ metronome: 20, ear: 10, improv: 5, songwriting: 10, metronomeBlocks: 4 }), { ok: true, value: { metronome: 20, ear: 10, improv: 5, songwriting: 10, metronomeBlocks: 4, cue: true } });
  assert.deepEqual(checkSessionConfig({ metronome: 20, ear: 10, songwriting: 10, metronomeBlocks: 4 }), { ok: true, value: { metronome: 20, ear: 10, improv: 5, songwriting: 10, metronomeBlocks: 4, cue: true } }, 'no improv given: 5');
  assert.match((checkSessionConfig({ metronome: 20, ear: 10, improv: -1, songwriting: 10, metronomeBlocks: 4 }) as { error: string }).error, /Improv/);
  assert.match((checkSessionConfig({ metronome: Number.NaN, ear: 10, songwriting: 10, metronomeBlocks: 4 }) as { error: string }).error, /Metronome/);
  assert.match((checkSessionConfig({ metronome: 0, ear: 0, improv: 0, songwriting: 0, metronomeBlocks: 4 }) as { error: string }).error, /at least one minute/);
  assert.equal(checkSessionConfig({ metronome: 25, ear: 10, songwriting: 10, metronomeBlocks: 13 }).ok, false);
  assert.equal(checkSessionConfig({ metronome: 25.5, ear: 10, songwriting: 10, metronomeBlocks: 5 }).ok, false);
});

test('plan: uneven minutes split to whole seconds and add up; never more blocks than minutes; a 0-minute module is left out', () => {
  const p = planSession({ metronome: 26, ear: 0, improv: 0, songwriting: 7, metronomeBlocks: 4 });
  assert.deepEqual(p.map((b) => b.module), ['metronome', 'metronome', 'metronome', 'metronome', 'songwriting']);
  assert.equal(p.filter((b) => b.module === 'metronome').reduce((s, b) => s + b.ms, 0), 26 * MIN);
  assert.ok(p.every((b) => b.ms % 1000 === 0));
  assert.equal(planSession({ metronome: 3, ear: 10, improv: 5, songwriting: 10, metronomeBlocks: 12 }).filter((b) => b.module === 'metronome').length, 3);
});

// ---------------------------------------------------------- randomizers --

test('click-mode randomizer: steady, ramp, gap and ladder all come up; never the previous one', () => {
  const rng = seededRng(3);
  const seen = new Set<string>();
  for (let i = 0; i < 400; i++) seen.add(randomClickMode(rng));
  assert.deepEqual([...seen].sort(), [...WORKOUTS].sort());
  for (const prev of WORKOUTS) for (let i = 0; i < 200; i++) assert.notEqual(randomClickMode(rng, prev), prev);
});

test('songwriting randomizer: all 20 prompts come up; never the previous one', () => {
  assert.equal(PROMPTS.length, 20);
  const rng = seededRng(5);
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) seen.add(randomPrompt(rng).id);
  assert.equal(seen.size, 20);
  let prev = randomPrompt(rng);
  for (let i = 0; i < 500; i++) {
    const next = randomPrompt(rng, prev);
    assert.notEqual(next.id, prev.id);
    prev = next;
  }
});

test('improv randomizer: acoustic or electric, 1 to 6 chords, the instruction text; every combination comes up; never the previous draw', () => {
  const rng = seededRng(11);
  const seen = new Set<string>();
  for (let i = 0; i < 1500; i++) {
    const d = randomImprov(rng);
    assert.ok((IMPROV_GUITARS as readonly string[]).includes(d.guitar));
    assert.ok(Number.isInteger(d.chords) && d.chords >= IMPROV_CHORDS.min && d.chords <= IMPROV_CHORDS.max);
    assert.equal(d.instruction, IMPROV_INSTRUCTION);
    assert.match(d.text, /^(Acoustic|Electric) · [1-6] chords? · Pick a new chord$/);
    seen.add(d.text);
  }
  assert.equal(seen.size, IMPROV_GUITARS.length * 6, 'all 12 combinations');
  let prev = randomImprov(rng);
  for (let i = 0; i < 500; i++) {
    const next = randomImprov(rng, prev);
    assert.notEqual(next.text, prev.text);
    prev = next;
  }
});

test('every module with a draw: a re-roll never repeats the draw on show (metronome workout + key + click, ear combination, improv); songwriting has nothing to draw', () => {
  const rng = seededRng(9);
  for (const module of ['metronome', 'ear', 'improv'] as const) {
    let prev: Draw = drawFor(module, rng);
    for (let i = 0; i < 300; i++) {
      const next = drawFor(module, rng, prev);
      assert.equal(next.kind, module);
      assert.notEqual(next.text, prev.text, module);
      if (next.kind === 'metronome' && prev.kind === 'metronome') {
        assert.notEqual(next.suggestion.text, prev.suggestion.text, 'a new workout or key');
        assert.notEqual(next.mode, prev.mode, 'a new click mode');
        assert.ok(METRONOME_WORKOUTS.some((w) => w.id === next.suggestion.workout));
      }
      if (next.kind === 'ear') assert.match(next.suggestion.alternative, /Beato/, 'the Beato alternative goes with every ear draw');
      if (next.kind === 'improv') assert.match(next.text, /Pick a new chord$/);
      prev = next;
    }
  }
  // Each metronome sub-block is its own draw, never the same as the block before.
  for (let seed = 1; seed < 60; seed++) {
    const plan = planSession(DEFAULT_SESSION);
    const draws = drawPlan(plan, seededRng(seed));
    for (let i = 1; i < 4; i++) assert.notEqual(draws[`metronome-${i + 1}`]!.text, draws[`metronome-${i}`]!.text);
    assert.equal(draws.ear!.kind, 'ear');
    assert.equal(draws.improv!.kind, 'improv');
    assert.deepEqual(draws.songwriting, { kind: 'songwriting', text: '' }, 'songwriting: a timer only, no prompt, no sentence');
  }
  assert.deepEqual(drawFor('songwriting', seededRng(1), drawFor('songwriting', seededRng(2))), { kind: 'songwriting', text: '' });
  // On a run: the re-roll changes only that block, never to the same draw.
  const r = fresh(2);
  const again = rerollBlock(r, 'metronome-1', seededRng(77));
  assert.notEqual(again.draws['metronome-1']!.text, r.draws['metronome-1']!.text);
  assert.equal(again.draws.ear, r.draws.ear);
  assert.equal(rerollBlock(r, 'nope', seededRng(1)), r);
});

// ------------------------------------------------------- tempo progress --

test('progression: after 3 clean reps at a tempo the card suggests +5 BPM; sloppy reps do not count', () => {
  assert.deepEqual(suggestTempo([]), { tempo: 80, best: null, cleanAtBest: 0, stepUp: false }, 'nothing yet: 80');
  assert.equal(suggestTempo([{ tempo: 96, clean: false }]).tempo, 96, 'no clean rep: the last tempo tried');
  const two = [{ tempo: 100, clean: true }, { tempo: 100, clean: false }, { tempo: 100, clean: true }];
  assert.deepEqual(suggestTempo(two), { tempo: 100, best: 100, cleanAtBest: 2, stepUp: false });
  const three = [...two, { tempo: 100, clean: true }];
  assert.deepEqual(suggestTempo(three), { tempo: 105, best: 100, cleanAtBest: 3, stepUp: true });
  // One clean rep at the new tempo: that is the best now, one of three.
  assert.deepEqual(suggestTempo([...three, { tempo: 105, clean: true }]), { tempo: 105, best: 105, cleanAtBest: 1, stepUp: false });
  // Slower clean reps never pull the best down.
  assert.equal(suggestTempo([...three, { tempo: 90, clean: true }]).tempo, 105);
  // Never past the metronome's top speed.
  assert.equal(suggestTempo(Array.from({ length: 3 }, () => ({ tempo: 298, clean: true }))).tempo, 298);
});

test('the click for every mode is a valid metronome config at the card tempo; reps log on one exercise per workout', () => {
  for (const mode of WORKOUTS) {
    const c = clickConfig(DEFAULT_CONFIG, mode, 104);
    assert.ok(validateConfig(c).ok, mode);
    assert.equal(c.workout, mode);
    assert.equal(mode === 'ramp' ? c.targetBpm : c.bpm, 104, `${mode} plays at (or climbs to) the card tempo`);
  }
  assert.ok(validateConfig(clickConfig(DEFAULT_CONFIG, 'ramp', 30)).ok);
  assert.deepEqual(sessionExercise('scales'), { id: 'session-scales', cardId: 'mx-session-scales-c', name: 'Scales' });
  assert.equal(new Set(METRONOME_WORKOUTS.map((w) => sessionExercise(w.id).cardId)).size, 5);
});

// ------------------------------------------------------------ the clock --

test('one tap starts it; time counts on the wall clock; pause and resume', () => {
  const r0 = fresh();
  assert.equal(r0.started, false);
  assert.equal(currentBlock(r0)?.id, 'metronome-1');
  const r1 = startSession(r0, T0);
  assert.equal(r1.started, true);
  assert.ok(isRunning(r1));
  assert.equal(blockRemaining(r1, T0 + 90_000), 3.5 * MIN);
  const p = pauseSession(r1, T0 + 2 * MIN);
  assert.equal(isRunning(p), false);
  assert.equal(blockElapsed(p, T0 + 20 * MIN), 2 * MIN, 'paused: no time passes');
  const r2 = startSession(p, T0 + 20 * MIN);
  assert.equal(blockElapsed(r2, T0 + 21 * MIN), 3 * MIN);
});

test('timer and progress survive a reload (saved as plain data, rebuilt and checked)', () => {
  const r = settle(startSession(fresh(4), T0), T0 + 7 * MIN);
  const back = roundTrip(r)!;
  assert.deepEqual(back, r);
  assert.equal(currentBlock(back)?.id, 'metronome-2');
  assert.equal(blockElapsed(back, T0 + 7 * MIN), 2 * MIN);
  // Reopened later (the phone locked): the clock kept going.
  assert.equal(currentBlock(settle(back, T0 + 11 * MIN))?.id, 'metronome-3');
  // Another day, or a damaged save: a fresh session instead.
  assert.equal(parseSessionRun(JSON.parse(JSON.stringify(r)), '2026-12-09'), null);
  for (const bad of [null, 'x', { ...r, index: 99 }, { ...r, plan: [] }, { ...r, draws: {} }, { ...r, runningSince: 'soon' }, { ...r, draws: { ...r.draws, ear: { suggestion: { guitar: 'banjo', source: 'vinyl' } } } }]) {
    assert.equal(parseSessionRun(JSON.parse(JSON.stringify(bad)), DAY), null);
  }
});

test('auto-advance: when a block ends the next starts by itself, at the moment it ended; the whole session runs to done', () => {
  const r = startSession(fresh(6), T0);
  const a = settle(r, T0 + 5 * MIN - 1);
  assert.equal(a, r, 'not yet');
  const b = settle(r, T0 + 5 * MIN + 30_000);
  assert.equal(currentBlock(b)?.id, 'metronome-2');
  assert.equal(b.runningSince, T0 + 5 * MIN, 'the next block started when the last one ended');
  assert.equal(blockRemaining(b, T0 + 5 * MIN + 30_000), 4.5 * MIN);
  assert.deepEqual(b.pending, [{ blockId: 'metronome-1', module: 'metronome', ms: 5 * MIN, at: T0 + 5 * MIN }]);
  assert.equal(nextBlock(b)?.id, 'metronome-3');
  assert.deepEqual([20, 29, 30, 34, 35, 44].map((m) => currentBlock(settle(r, T0 + m * MIN))?.module), ['ear', 'ear', 'improv', 'improv', 'songwriting', 'songwriting'], '20 min of metronome, then ear 10, improv 5, songwriting 10');
  assert.equal(nextBlock(settle(r, T0 + 31 * MIN))?.id, 'songwriting');
  const done = settle(r, T0 + 3 * 60 * MIN);
  assert.ok(isDone(done));
  assert.equal(done.runningSince, null);
  assert.equal(done.playedMs, 45 * MIN);
  assert.equal(minutesPlayed(done, T0 + 3 * 60 * MIN), 45);
  assert.equal(done.pending.length, 7);
  assert.equal(done.pending.at(-1)!.at, T0 + 45 * MIN, 'the last block ended at 45 minutes, not when the app looked');
  // Paused: nothing advances.
  const paused = pauseSession(r, T0 + MIN);
  assert.equal(settle(paused, T0 + 60 * MIN), paused);
});

test('skip and back: skip keeps the time played; back restarts the block, or within its first seconds goes to the one before', () => {
  const r = startSession(fresh(8), T0);
  const s = skipBlock(r, T0 + 2 * MIN);
  assert.equal(currentBlock(s)?.id, 'metronome-2');
  assert.equal(s.runningSince, T0 + 2 * MIN, 'the next block runs straight away');
  assert.deepEqual(s.pending.map((x) => x.ms), [2 * MIN]);
  const early = backBlock(s, T0 + 2 * MIN + BACK_RESTART_MS - 1);
  assert.equal(currentBlock(early)?.id, 'metronome-1', 'back at the start of a block: the block before');
  const late = backBlock(s, T0 + 4 * MIN);
  assert.equal(currentBlock(late)?.id, 'metronome-2', 'back later: this block again from the top');
  assert.equal(blockElapsed(late, T0 + 4 * MIN), 0);
  assert.equal(currentBlock(backBlock(r, T0 + 1000))?.id, 'metronome-1', 'nothing before the first block');
  // Skipping a paused session leaves it paused.
  assert.equal(skipBlock(pauseSession(r, T0 + MIN), T0 + 2 * MIN).runningSince, null);
});

test('logging: each played segment of a minute or more is the existing `played` event; shorter ones are not logged', () => {
  const done = settle(startSession(fresh(10), T0), T0 + 46 * MIN);
  const events = done.pending.map(segmentRecord);
  assert.deepEqual(events.map((e) => (e && e.ok ? e.value : null)), [5, 5, 5, 5, 10, 5, 10].map((minutes) => ({ type: 'played', minutes })));
  assert.equal(segmentRecord({ blockId: 'ear', module: 'ear', ms: 59_000, at: T0 }), null);
  assert.deepEqual(segmentRecord({ blockId: 'ear', module: 'ear', ms: 150_000, at: T0 }), { ok: true, value: { type: 'played', minutes: 3 } });
  const one = withoutSegment(done, done.pending[0]!);
  assert.equal(one.pending.length, 6);
  // Played events count for the streak.
  let log: Log = emptyLog();
  for (const e of events) log = append(log, ok(e!), ctx).log;
  assert.equal(project(log).activity.filter((a) => a.type === 'played').length, 7);
});

test('streak: practice days in a row, counted from today (or yesterday while today is still open)', () => {
  const at = (d: number, h = 18) => Date.UTC(2026, 11, d, h);
  assert.equal(streakDays([], UTC, at(8)), 0);
  assert.equal(streakDays([at(8)], UTC, at(8, 20)), 1);
  assert.equal(streakDays([at(6), at(7), at(8), at(8, 19)], UTC, at(8, 20)), 3);
  assert.equal(streakDays([at(6), at(7)], UTC, at(8, 20)), 2, 'nothing yet today: still alive');
  assert.equal(streakDays([at(5), at(7)], UTC, at(8, 20)), 1, 'a gap ends it');
  assert.equal(streakDays([at(8, 2)], UTC, at(8, 20)), 1, '2am belongs to the day before (the day starts at 4), which still counts');
  assert.equal(streakDays([at(7, 2)], UTC, at(8, 20)), 0, '2am on the 7th is the 6th: too long ago');
});

// ----------------------------------- the session's settings: a module item --

const MINE = { metronome: 20, ear: 5, improv: 8, songwriting: 10, metronomeBlocks: 4, cue: false };
async function configSetup() {
  let t = Date.UTC(2026, 11, 8, 9);
  const now = () => (t += 60_000);
  const replica = await Replica.open(memoryStore(), 'phone', { now });
  await replica.record(BLAKE_SETTINGS_EVENT);
  const host = createHost(replica, SESSION_CONFIG, { now });
  return { replica, host };
}
const configItem = (fields: Record<string, string | number | boolean>, module = 'daily-session'): EventBody => ({ type: 'item-set', item: { id: SESSION_CONFIG_ITEM, module, fields } });

test('settings item: minutes, blocks and the cue round-trip through one module item, written through the contract', async () => {
  const { replica, host } = await configSetup();
  assert.equal(storedSessionConfig(replica.library), null, 'nothing stored yet: callers fall back to the device cache, then the defaults');
  const r = await saveSessionConfig(host, MINE);
  assert.ok(r.ok);
  assert.deepEqual(storedSessionConfig(replica.library), MINE);
  const it = replica.library.items.get(SESSION_CONFIG_ITEM)!;
  assert.equal(SESSION_CONFIG_ITEM, 'ds-config');
  assert.equal(it.module, 'daily-session');
  assert.deepEqual(it.fields, { metronome: 20, ear: 5, improv: 8, songwriting: 10, metronomeBlocks: 4, cue: false }, 'flat fields: numbers and one boolean');
  assert.deepEqual(fromFields(toFields(MINE)), MINE);
  // The event on the log is a plain item-set: no new shape.
  assert.equal(replica.log.at(-1)!.type, 'item-set');
  // Saving the same again writes nothing; changing one field writes one event; the latest wins.
  const n = replica.log.length;
  await saveSessionConfig(host, MINE);
  assert.equal(replica.log.length, n);
  await saveSessionConfig(host, { ...MINE, cue: true });
  assert.equal(replica.log.length, n + 1);
  assert.equal(storedSessionConfig(replica.library)!.cue, true);
  assert.ok(host.enabled);
});

test('settings item: invalid or oversized values are refused without a write; stored junk falls back to the defaults', async () => {
  const { replica, host } = await configSetup();
  const n = replica.log.length;
  for (const bad of [{ ...MINE, metronome: 241 }, { ...MINE, metronomeBlocks: 0 }, { ...MINE, ear: -1 }, { ...MINE, songwriting: 1.5 }, { ...MINE, metronome: 0, ear: 0, improv: 0, songwriting: 0 }, { ...MINE, improv: 241 }, { ...MINE, improv: 2.5 }, { ...MINE, cue: 'yes' }]) {
    assert.equal((await saveSessionConfig(host, bad)).ok, false, JSON.stringify(bad));
  }
  assert.equal(replica.log.length, n, 'nothing reached the log');
  assert.ok(host.enabled, 'a refused edit does not switch the module off');
  // Junk that did get into the log (another build, a hand-edited row): the validator takes any flat fields, the reader checks them.
  for (const fields of [{ metronome: 99999, ear: 10, songwriting: 10, metronomeBlocks: 5, cue: true }, { metronome: 25, ear: 10, songwriting: 10, metronomeBlocks: 5, cue: 'maybe' }, { metronome: 25, ear: 10, improv: 999, songwriting: 10, metronomeBlocks: 5, cue: true }, { metronome: 25, ear: 10, improv: 'x', songwriting: 10, metronomeBlocks: 5, cue: true }, { metronome: '25' }, {}]) {
    const lib = project(record(device('junk'), [configItem(fields)]));
    assert.deepEqual(storedSessionConfig(lib), DEFAULT_SESSION, JSON.stringify(fields));
  }
  // An item with the same id owned by another module is not ours.
  const other = project(record(device('other'), [configItem({ title: 'x' }, 'songs')]));
  assert.equal(storedSessionConfig(other), null);
});

test('settings item: an item written before the improv block (no improv field) still reads as saved, with improv 5; the old 25 / 5 blocks are a saved setting, not a default', async () => {
  // The exact shape the previous build wrote: five flat fields, no improv.
  const before = { metronome: 25, ear: 10, songwriting: 10, metronomeBlocks: 5, cue: true };
  const lib = project(record(device('phone'), [configItem(before)]));
  assert.deepEqual(storedSessionConfig(lib), { metronome: 25, ear: 10, improv: 5, songwriting: 10, metronomeBlocks: 5, cue: true });
  assert.deepEqual(planSession(storedSessionConfig(lib)!).map((b) => b.id), ['metronome-1', 'metronome-2', 'metronome-3', 'metronome-4', 'metronome-5', 'ear', 'improv', 'songwriting'], 'what was saved is kept; improv is added at 5');
  // Other saved values, and a muted cue, stay as stored.
  const mine = project(record(device('phone'), [configItem({ metronome: 30, ear: 5, songwriting: 15, metronomeBlocks: 3, cue: false })]));
  assert.deepEqual(storedSessionConfig(mine), { metronome: 30, ear: 5, improv: 5, songwriting: 15, metronomeBlocks: 3, cue: false });
  // The same through the module: nothing is rewritten by reading; saving afterwards adds the field.
  const { replica, host } = await configSetup();
  await replica.record(configItem(before));
  const n = replica.log.length;
  assert.deepEqual(storedSessionConfig(replica.library), { ...before, improv: 5 });
  assert.equal(replica.log.length, n, 'reading writes nothing');
  assert.ok((await saveSessionConfig(host, { ...before, improv: 5 })).ok);
  assert.deepEqual(replica.library.items.get(SESSION_CONFIG_ITEM)!.fields, { ...before, improv: 5 });
  // The new item shape is still flat fields the unchanged validator accepts.
  assert.ok(validateBody(configItem(toFields(DEFAULT_SESSION))).ok);
  // A newer item read by this build keeps working if a later build adds fields: unknown fields are ignored.
  assert.deepEqual(storedSessionConfig(project(record(device('phone'), [configItem({ ...toFields(DEFAULT_SESSION), later: 'x' })]))), DEFAULT_SESSION);
});

test('settings item: the latest write on any device wins after a merge, in either order', () => {
  const a = record(device('phone', Date.UTC(2026, 11, 8, 9)), [configItem(toFields({ ...DEFAULT_SESSION, metronome: 30 }))]);
  const b = record(device('laptop', Date.UTC(2026, 11, 8, 10)), [configItem(toFields({ ...DEFAULT_SESSION, metronome: 15, cue: false }))]);
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const m = merge(x, y);
    assert.deepEqual(m.rejected, []);
    assert.deepEqual(storedSessionConfig(project(m.log)), { ...DEFAULT_SESSION, metronome: 15, cue: false }, 'the laptop wrote last');
  }
});

test('settings item: it can not overwrite another module\'s item (the module is switched off, the item is untouched)', async () => {
  const { replica, host } = await configSetup();
  await replica.record(configItem({ title: 'A song' }, 'songs'));
  await assert.rejects(() => saveSessionConfig(host, MINE), /belongs to another module/);
  assert.equal(host.enabled, false);
  assert.equal(replica.library.items.get(SESSION_CONFIG_ITEM)!.module, 'songs');
  // The metronome's own preferences item is a different id and unaffected.
  const metronome = createHost(replica, METRONOME);
  assert.ok((await savePrefs(metronome, { ...DEFAULT_CONFIG, bpm: 90 })).ok);
  assert.ok(replica.library.items.has(PREFS_ITEM));
});

test('older app versions: the item passes the unchanged validator, is ignored, and everything else derives exactly as before', async () => {
  // A log as an older build holds it: settings, a card, two reviews.
  const base = record(device('phone', Date.UTC(2026, 11, 8, 9)), [BLAKE_SETTINGS_EVENT, item('i1'), card('c1', 'i1'), review('c1', 'good'), review('c1', 'again')]);
  const { replica, host } = await configSetup();
  await saveSessionConfig(host, MINE);
  const written = replica.log.at(-1)!;
  // 1. validate.ts is untouched by this feature: its validateBody accepts the exact event body.
  const { id: _id, at: _at, device: _device, v: _v, ...body } = written as unknown as Record<string, unknown>;
  const checked = validateBody(body);
  assert.ok(checked.ok, checked.ok ? '' : checked.error);
  const fields = (body as { item: { fields: Record<string, unknown> } }).item.fields;
  assert.deepEqual(fields, { metronome: 20, ear: 5, improv: 8, songwriting: 10, metronomeBlocks: 4, cue: false });
  assert.ok(Object.values(fields).every((v) => ['string', 'number', 'boolean'].includes(typeof v)), 'flat details only');
  // 2. Merged in (the sync path), nothing is set aside as a bad row.
  const withItem = merge(base, [written]);
  assert.deepEqual(withItem.rejected, [], 'no bad rows set aside');
  assert.equal(withItem.log.length, base.length + 1);
  // 3. The same cards, reviews, settings, activity, goals and the day's session with and without it.
  const without = project(base);
  const withIt = project(withItem.log);
  assert.deepEqual([...withIt.cards], [...without.cards]);
  assert.deepEqual([...withIt.reviews], [...without.reviews]);
  assert.deepEqual(withIt.settings, without.settings);
  assert.deepEqual(withIt.activity, without.activity);
  assert.deepEqual([...withIt.goals], [...without.goals]);
  assert.deepEqual([...withIt.items].filter(([k]) => k !== SESSION_CONFIG_ITEM), [...without.items], 'the new item is the only addition');
  const at = Date.UTC(2026, 11, 9, 14);
  assert.deepEqual(sessionFor(withIt, at), sessionFor(without, at));
  // 4. It has no card, so no card list, queue or count can show it.
  assert.ok([...withIt.cards.values()].every((c) => c.itemId !== SESSION_CONFIG_ITEM));
  // 5. The settings event is unchanged, and a new event type is still refused: the item is the only way.
  assert.equal(validateBody({ type: 'settings-set', settings: { desiredRetention: 0.9, windows: [], dailySession: { metronome: 25 } } }).ok, false);
  assert.equal(validateBody({ type: 'settings-set', settings: { desiredRetention: 0.9, windows: [], sessionCue: true } }).ok, false);
  assert.equal(validateBody({ type: 'session-config-set', config: {} }).ok, false);
});

// ------------------------------------------------------ the block cue --

test('cue: on and on time gives the chime and a vibration; quiet hours no sound, a short vibration only; off, hidden or late, nothing', () => {
  const on = { enabled: true, quiet: false, lateMs: 0, visible: true };
  assert.deepEqual(blockCue(on), { sound: true, vibrate: true });
  assert.deepEqual(blockCue({ ...on, lateMs: CUE_LATE_MS }), { sound: true, vibrate: true }, 'right on the limit is still on time');
  assert.deepEqual(blockCue({ ...on, quiet: true }), { sound: false, vibrate: true }, 'quiet hours: the quieter option');
  assert.equal(blockCue({ ...on, enabled: false }), null, 'muted: no sound and no vibration');
  assert.equal(blockCue({ ...on, enabled: false, quiet: true }), null);
  assert.equal(blockCue({ ...on, lateMs: CUE_LATE_MS + 1 }), null, 'a block that ended long ago (the page was asleep) would only startle');
  assert.equal(blockCue({ ...on, visible: false }), null, 'a page not on screen can not sound or vibrate');
});

test('cue: quiet hours are the library\'s (isQuiet), the rule the metronome and ear training use', async () => {
  const { replica } = await configSetup();
  // Blake's fixture: quiet 10:30 to 16:00 in New York (UTC-5 in December).
  const at = (h: number) => Date.UTC(2026, 11, 8, h);
  const decide = (t: number) => blockCue({ enabled: true, quiet: isQuiet(replica.library, t), lateMs: 0, visible: true });
  assert.deepEqual(decide(at(14)), { sound: true, vibrate: true }, '9:00 in New York');
  assert.deepEqual(decide(at(17)), { sound: false, vibrate: true }, '12:00 in New York: quiet');
  assert.deepEqual(decide(at(22)), { sound: true, vibrate: true }, '17:00 in New York');
});
