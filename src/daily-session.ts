/**
 * The daily session (Blake Zuniga, 2026-12-08): 45 minutes of hands-on guitar,
 * no flashcards. Metronome work (20 min, split into 4 sub-blocks, each its own
 * random draw), ear training (10 min), improv (5 min) and songwriting (10 min,
 * a plain timer: Blake writes on his own). Opening the
 * app shows it; one tap starts it; each block's timer runs on the wall clock
 * and the next block starts by itself when one ends.
 *
 * Pure functions only, like practice.ts: the settings, a seeded Rng and the
 * time go in; a plan and a small run value come out. The app keeps the run on
 * the device (so a reload carries on where it was) and writes what was played
 * to the log as the existing `played` event (segmentRecord): no new event type,
 * no goal needed, and older app versions read it unchanged.
 *
 * The metronome, ear and improv blocks have randomized options with a re-roll
 * that never repeats the draw just shown: the metronome's workout + key
 * (randomMetronome) plus a click mode (randomClickMode), the ear randomizer
 * (randomEar), and the improv randomizer (randomImprov: acoustic or electric and
 * 1 to 6 chords). The songwriting block has no draw (round 3: a timer only);
 * randomPrompt and the 20 prompts stay for the older Home and goal flows.
 */
import { addDays, practiceDay } from './day.ts';
import type { DayStart, EventBody } from './model.ts';
import type { Validation } from './validate.ts';
import { validateBody } from './validate.ts';
import { pick } from './random.ts';
import type { Rng } from './random.ts';
import { MAX_BPM, MIN_BPM, WORKOUTS } from './modules/metronome/core.ts';
import type { MetronomeConfig, Workout } from './modules/metronome/core.ts';
import { KEYS, METRONOME_WORKOUTS, metronomeSuggestion, randomMetronome } from './modules/metronome/randomizer.ts';
import type { MetronomeSuggestion, WorkoutId } from './modules/metronome/randomizer.ts';
import { randomImprov, improvSuggestion, IMPROV_CHORDS, IMPROV_GUITARS } from './modules/recorder/randomizer.ts';
import type { ImprovSuggestion } from './modules/recorder/randomizer.ts';
import { randomEar, suggestionOf as earSuggestion, EAR_GUITARS, EAR_SOURCES } from './modules/ear/randomizer.ts';
import type { EarSuggestion } from './modules/ear/randomizer.ts';
import { PROMPTS } from './modules/songwriting/prompts.ts';
import type { SongwritingPrompt } from './modules/songwriting/prompts.ts';

const MIN = 60_000;

// ------------------------------------------------------------- settings --

/**
 * Minutes per module (0 leaves a module out), how many blocks the metronome's minutes split into, and whether a
 * block change gives a cue (sound and vibration). Saved as ONE module item written through the module contract
 * (src/modules/session-config.ts), so it syncs across devices and older app versions accept it and ignore it.
 * NOT a settings-event field (validate.ts rejects unknown fields: every older build would set the whole settings
 * event aside) and NOT a new event type (rejected the same way). localStorage only caches it.
 */
export interface SessionConfig {
  readonly metronome: number;
  readonly ear: number;
  /** Added in round 3; an item saved without it reads as 5. */
  readonly improv: number;
  readonly songwriting: number;
  readonly metronomeBlocks: number;
  /** The block-change cue (a chime and a short vibration). False mutes it. */
  readonly cue: boolean;
}

/**
 * Blake's defaults (round 3): 20 + 10 + 5 + 10 = 45 minutes, the metronome in 4 blocks of 5, the cue on. A config saved
 * earlier (25 minutes in 5 blocks, no improv) is a saved setting, not a default: it reads as saved, with improv at 5.
 */
export const DEFAULT_SESSION: SessionConfig = Object.freeze({ metronome: 20, ear: 10, improv: 5, songwriting: 10, metronomeBlocks: 4, cue: true });

/** What the settings accept (0 minutes leaves a module out of the session). */
export const SESSION_LIMITS = Object.freeze({ minutes: Object.freeze({ min: 0, max: 240 }), blocks: Object.freeze({ min: 1, max: 12 }) });

/**
 * The session as the user set it, or the defaults. `stored` is whatever the device or the log item kept (anything
 * unreadable or out of range gives the defaults). A config saved before the cue existed has no `cue`: it is on; one
 * saved before the improv block existed has no `improv`: it is DEFAULT_SESSION.improv minutes (its other values stay).
 */
export function sessionConfig(stored: unknown): SessionConfig {
  if (typeof stored !== 'object' || stored === null) return DEFAULT_SESSION;
  const o = stored as Record<string, unknown>;
  const c = checkSessionConfig({ metronome: o.metronome, ear: o.ear, improv: o.improv, songwriting: o.songwriting, metronomeBlocks: o.metronomeBlocks, cue: o.cue });
  return c.ok ? c.value : DEFAULT_SESSION;
}

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Checks a session edit from the Settings form; a friendly error instead of a refused event. `cue` left out means on, `improv` left out means 5 (an item saved before the improv block). */
export function checkSessionConfig(input: { readonly [K in Exclude<keyof SessionConfig, 'cue' | 'improv'>]: unknown } & { readonly cue?: unknown; readonly improv?: unknown }): Validation<SessionConfig> {
  const { min, max } = SESSION_LIMITS.minutes;
  for (const k of ['metronome', 'ear', 'songwriting'] as const) {
    if (!isInt(input[k], min, max)) return { ok: false, error: `${MODULE_LABEL[k]}: whole minutes from ${min} to ${max}` };
  }
  const improv = input.improv === undefined ? DEFAULT_SESSION.improv : input.improv;
  if (!isInt(improv, min, max)) return { ok: false, error: `${MODULE_LABEL.improv}: whole minutes from ${min} to ${max}` };
  const b = SESSION_LIMITS.blocks;
  if (!isInt(input.metronomeBlocks, b.min, b.max)) return { ok: false, error: `Metronome blocks: a whole number from ${b.min} to ${b.max}` };
  if (input.cue !== undefined && typeof input.cue !== 'boolean') return { ok: false, error: 'Block-change cue: on or off' };
  const c = input as { metronome: number; ear: number; songwriting: number; metronomeBlocks: number };
  if (c.metronome + c.ear + improv + c.songwriting < 1) return { ok: false, error: 'The session needs at least one minute' };
  return { ok: true, value: { metronome: c.metronome, ear: c.ear, improv, songwriting: c.songwriting, metronomeBlocks: c.metronomeBlocks, cue: input.cue ?? true } };
}

// ------------------------------------------------------------------ cue --

/** A block that ended longer ago than this (the page was asleep) gets no cue: it would only startle. */
export const CUE_LATE_MS = 5000;

/** What a block change does: play the chime, and/or vibrate (only where the device can). */
export interface CueDecision {
  readonly sound: boolean;
  readonly vibrate: boolean;
}

/**
 * The cue for a block that changed by itself (the auto-advance; a tap on Skip or Back gets none: the person just
 * touched the phone). Pure: the caller says whether the cue is on, whether it is quiet hours, how long ago the block
 * ended and whether the page is on screen.
 *  - Off: nothing. A page not on screen, or a block that ended more than CUE_LATE_MS ago: nothing.
 *  - Quiet hours: the quieter option, no sound, a short vibration only.
 *  - Otherwise: the chime and the vibration.
 */
export function blockCue(o: { readonly enabled: boolean; readonly quiet: boolean; readonly lateMs: number; readonly visible: boolean }): CueDecision | null {
  if (!o.enabled || !o.visible || o.lateMs > CUE_LATE_MS) return null;
  return { sound: !o.quiet, vibrate: true };
}

// ----------------------------------------------------------------- plan --

/** What the plan needs of the config: the minutes and the blocks (not the cue). */
export type SessionPlanConfig = Omit<SessionConfig, 'cue'>;

export type SessionModule = 'metronome' | 'ear' | 'improv' | 'songwriting';
/** The session's order. */
export const SESSION_MODULES: readonly SessionModule[] = Object.freeze(['metronome', 'ear', 'improv', 'songwriting'] as const);
export const MODULE_LABEL: Readonly<Record<SessionModule, string>> = Object.freeze({ metronome: 'Metronome', ear: 'Ear training', improv: 'Improv', songwriting: 'Songwriting' });

export interface PlanBlock {
  /** "metronome-1" … "metronome-N", "ear", "improv", "songwriting". Stable within a run. */
  readonly id: string;
  readonly module: SessionModule;
  /** 1-based part of its module, and how many parts the module has. */
  readonly part: number;
  readonly parts: number;
  readonly ms: number;
}

/**
 * The session's blocks, in order: the metronome's sub-blocks (its minutes
 * split as evenly as whole seconds allow; never more blocks than minutes),
 * then ear training, improv, then songwriting. A module set to 0 minutes is left out.
 */
export function planSession(c: SessionPlanConfig): PlanBlock[] {
  const out: PlanBlock[] = [];
  if (c.metronome > 0) {
    const total = c.metronome * MIN;
    const n = Math.max(1, Math.min(c.metronomeBlocks, c.metronome));
    const edge = (i: number) => Math.round((total * i) / n / 1000) * 1000;
    for (let i = 0; i < n; i++) out.push({ id: `metronome-${i + 1}`, module: 'metronome', part: i + 1, parts: n, ms: edge(i + 1) - edge(i) });
  }
  if (c.ear > 0) out.push({ id: 'ear', module: 'ear', part: 1, parts: 1, ms: c.ear * MIN });
  if (c.improv > 0) out.push({ id: 'improv', module: 'improv', part: 1, parts: 1, ms: c.improv * MIN });
  if (c.songwriting > 0) out.push({ id: 'songwriting', module: 'songwriting', part: 1, parts: 1, ms: c.songwriting * MIN });
  return out;
}

/** Minutes per module in a plan (for the opening screen's blocks). */
export function moduleMinutes(plan: readonly PlanBlock[]): { readonly module: SessionModule; readonly minutes: number }[] {
  return SESSION_MODULES.flatMap((m) => {
    const ms = plan.filter((b) => b.module === m).reduce((s, b) => s + b.ms, 0);
    return ms > 0 ? [{ module: m, minutes: Math.round(ms / MIN) }] : [];
  });
}

// ------------------------------------------------------------ randomizers --

/** One of the metronome's click modes (steady, ramp, gap, ladder); never `previous`. */
export function randomClickMode(rng: Rng, previous?: Workout): Workout {
  const choices = previous === undefined ? WORKOUTS : WORKOUTS.filter((w) => w !== previous);
  return pick(choices.length > 0 ? choices : WORKOUTS, rng);
}

/** One of the 20 songwriting prompts; never the one shown just before. */
export function randomPrompt(rng: Rng, previous?: { readonly id: string }): SongwritingPrompt {
  const choices = previous === undefined ? PROMPTS : PROMPTS.filter((p) => p.id !== previous.id);
  return pick(choices.length > 0 ? choices : PROMPTS, rng);
}

export const CLICK_LABEL: Readonly<Record<Workout, string>> = Object.freeze({ steady: 'Steady click', ramp: 'Tempo ramp', gap: 'Gap click', ladder: 'Ladder rep' });

export interface MetronomeDraw {
  readonly kind: 'metronome';
  readonly suggestion: MetronomeSuggestion;
  readonly mode: Workout;
  /** "Scales in A · Tempo ramp". */
  readonly text: string;
}
export interface EarDraw {
  readonly kind: 'ear';
  readonly suggestion: EarSuggestion;
  readonly text: string;
}
export interface ImprovDraw {
  readonly kind: 'improv';
  readonly suggestion: ImprovSuggestion;
  /** "Electric · 4 chords · Pick a new chord". */
  readonly text: string;
}
/** The songwriting block has nothing drawn: a timer only (Blake writes on his own). `text` is always empty. */
export interface SongwritingDraw {
  readonly kind: 'songwriting';
  readonly text: '';
}
export type Draw = MetronomeDraw | EarDraw | ImprovDraw | SongwritingDraw;

const metronomeDraw = (suggestion: MetronomeSuggestion, mode: Workout): MetronomeDraw => ({ kind: 'metronome', suggestion, mode, text: `${suggestion.text} · ${CLICK_LABEL[mode]}` });

/**
 * A new draw for a block of `module`. With `previous` (the draw on show, or
 * the block before's), the result is never the same draw again: a metronome
 * re-roll changes the workout + key and the click mode, an ear re-roll the
 * combination, an improv re-roll the guitar and chord count. Songwriting has
 * nothing to draw.
 */
export function drawFor(module: SessionModule, rng: Rng, previous?: Draw): Draw {
  if (module === 'metronome') {
    const p = previous?.kind === 'metronome' ? previous : undefined;
    return metronomeDraw(randomMetronome(rng, p?.suggestion), randomClickMode(rng, p?.mode));
  }
  if (module === 'ear') {
    const s = randomEar(rng, previous?.kind === 'ear' ? previous.suggestion : undefined);
    return { kind: 'ear', suggestion: s, text: s.text };
  }
  if (module === 'improv') {
    const s = randomImprov(rng, previous?.kind === 'improv' ? previous.suggestion : undefined);
    return { kind: 'improv', suggestion: s, text: s.text };
  }
  return { kind: 'songwriting', text: '' };
}

/** A draw for every block; each metronome sub-block differs from the one before it. */
export function drawPlan(plan: readonly PlanBlock[], rng: Rng): Record<string, Draw> {
  const draws: Record<string, Draw> = {};
  let last: Draw | undefined;
  for (const b of plan) {
    const d = drawFor(b.module, rng, last?.kind === b.module ? last : undefined);
    draws[b.id] = d;
    last = d;
  }
  return draws;
}

// ------------------------------------------------------ metronome tempo --

export const DEFAULT_TEMPO = 80;
/** After this many clean reps at a tempo, the card suggests TEMPO_STEP faster. */
export const CLEAN_REPS_TO_STEP = 3;
export const TEMPO_STEP = 5;

export interface TempoSuggestion {
  /** The tempo the card suggests now. */
  readonly tempo: number;
  /** Fastest clean tempo so far (bestCleanTempo), or null. */
  readonly best: number | null;
  /** Clean reps at the best tempo. */
  readonly cleanAtBest: number;
  /** True when the suggestion is the best tempo + TEMPO_STEP. */
  readonly stepUp: boolean;
}

/**
 * Progression for one workout (pure, from its tempo history, oldest first):
 * the suggestion is the best clean tempo, and once that tempo has CLEAN_REPS_TO_STEP
 * clean reps, TEMPO_STEP BPM faster. No clean rep yet: the last tempo tried, else
 * the default.
 */
export function suggestTempo(reps: readonly { readonly tempo: number; readonly clean: boolean }[], fallback = DEFAULT_TEMPO): TempoSuggestion {
  const clean = reps.filter((r) => r.clean);
  if (clean.length === 0) {
    const last = reps.at(-1)?.tempo;
    return { tempo: clampTempo(last ?? fallback), best: null, cleanAtBest: 0, stepUp: false };
  }
  const best = Math.max(...clean.map((r) => r.tempo));
  const cleanAtBest = clean.filter((r) => r.tempo === best).length;
  const stepUp = cleanAtBest >= CLEAN_REPS_TO_STEP && best + TEMPO_STEP <= MAX_BPM;
  return { tempo: stepUp ? best + TEMPO_STEP : best, best, cleanAtBest, stepUp };
}

const clampTempo = (t: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(t)));

/** The click for a draw at a tempo, from the user's own metronome preferences (sound, volumes, meter). */
export function clickConfig(base: MetronomeConfig, mode: Workout, tempo: number): MetronomeConfig {
  const t = clampTempo(tempo);
  switch (mode) {
    case 'steady':
      return { ...base, workout: 'steady', bpm: t };
    case 'ramp':
      // Climbs to the card's tempo: from 10 under it, 2 BPM every 2 bars, then holds.
      return { ...base, workout: 'ramp', bpm: clampTempo(t - 10), targetBpm: t, stepBpm: 2, everyBars: 2 };
    case 'gap':
      return { ...base, workout: 'gap', bpm: t, playBars: 2, muteBars: 2 };
    case 'ladder':
      // One 8-bar rep at the card's tempo; it stops by itself, then Clean or Sloppy.
      return { ...base, workout: 'ladder', bpm: t, targetBpm: clampTempo(t + 20), stepBpm: TEMPO_STEP, repBars: 8 };
  }
}

/** The metronome exercise a session workout logs its reps on (made the first time it is used). */
export function sessionExercise(workout: WorkoutId): { readonly id: string; readonly cardId: string; readonly name: string } {
  const w = METRONOME_WORKOUTS.find((x) => x.id === workout);
  if (!w) throw new RangeError(`unknown workout ${workout}`);
  return { id: `session-${w.id}`, cardId: `mx-session-${w.id}-c`, name: w.label };
}

// ------------------------------------------------------------------- run --

/** Time played on one block, waiting to be written to the log. */
export interface Segment {
  readonly blockId: string;
  readonly module: SessionModule;
  readonly ms: number;
  /** When it ended (epoch ms). */
  readonly at: number;
}

/** One session: what the device keeps (and saves) between taps and reloads. Plain data. */
export interface SessionRun {
  readonly v: 1;
  readonly day: string;
  /** 1 for the day's first session; "Back to start" after one counts up. */
  readonly round: number;
  readonly plan: readonly PlanBlock[];
  readonly draws: Readonly<Record<string, Draw>>;
  readonly started: boolean;
  /** The block on now; plan.length once the session is done. */
  readonly index: number;
  /** Time counted on the block on now before the current run of the clock. */
  readonly elapsedMs: number;
  /** When the clock last started (epoch ms), or null while paused. */
  readonly runningSince: number | null;
  /** Total time played in finished segments. */
  readonly playedMs: number;
  /** Segments not yet written to the log. */
  readonly pending: readonly Segment[];
}

/** A segment shorter than this is not logged (a skip straight past a block). */
export const MIN_SEGMENT_MS = MIN;
/** Back within this much of a block's start goes to the block before; later, it restarts the block. */
export const BACK_RESTART_MS = 5000;

export function newSessionRun(day: string, config: SessionPlanConfig, rng: Rng, round = 1): SessionRun {
  const plan = planSession(config);
  return { v: 1, day, round, plan, draws: drawPlan(plan, rng), started: false, index: 0, elapsedMs: 0, runningSince: null, playedMs: 0, pending: [] };
}

export const isDone = (r: SessionRun): boolean => r.index >= r.plan.length;
export const currentBlock = (r: SessionRun): PlanBlock | null => r.plan[r.index] ?? null;
export const nextBlock = (r: SessionRun): PlanBlock | null => r.plan[r.index + 1] ?? null;
export const isRunning = (r: SessionRun): boolean => r.runningSince !== null && !isDone(r);

/** Time on the block on now, at `now` (never more than the block). */
export function blockElapsed(r: SessionRun, now: number): number {
  const b = currentBlock(r);
  if (!b) return 0;
  const live = r.runningSince === null ? 0 : Math.max(0, now - r.runningSince);
  return Math.min(b.ms, r.elapsedMs + live);
}
export const blockRemaining = (r: SessionRun, now: number): number => (currentBlock(r)?.ms ?? 0) - blockElapsed(r, now);

/** Leaves the block on now after `ms` of it, at `at`: the next block starts there (running if the clock ran). */
function leave(r: SessionRun, ms: number, at: number, to: number): SessionRun {
  const b = currentBlock(r)!;
  const running = r.runningSince !== null && to < r.plan.length;
  const seg = ms > 0 ? [{ blockId: b.id, module: b.module, ms, at }] : [];
  return { ...r, index: to, elapsedMs: 0, runningSince: running ? at : null, playedMs: r.playedMs + ms, pending: [...r.pending, ...seg] };
}

/**
 * The run at `now`: every block whose time ran out while the clock ran is
 * finished at the moment it ended, and the next one started then (so time
 * passes on the wall clock: a reload or a locked phone loses nothing, and a
 * long absence moves through as many blocks as the time covers). This is the
 * auto-advance.
 */
export function settle(r: SessionRun, now: number): SessionRun {
  let out = r;
  while (!isDone(out) && out.runningSince !== null) {
    const b = currentBlock(out)!;
    const endsAt = out.runningSince + (b.ms - out.elapsedMs);
    if (now < endsAt) break;
    out = leave(out, b.ms, endsAt, out.index + 1);
  }
  return out;
}

/** Starts the session (the one tap) or resumes it. */
export function startSession(r: SessionRun, now: number): SessionRun {
  const s = settle(r, now);
  if (isDone(s) || s.runningSince !== null) return { ...s, started: true };
  return { ...s, started: true, runningSince: now };
}

export function pauseSession(r: SessionRun, now: number): SessionRun {
  const s = settle(r, now);
  if (s.runningSince === null) return s;
  return { ...s, elapsedMs: blockElapsed(s, now), runningSince: null };
}

/** Skips to the next block; the time played on this one is kept (and logged if long enough). */
export function skipBlock(r: SessionRun, now: number): SessionRun {
  const s = settle(r, now);
  if (isDone(s)) return s;
  return leave(s, blockElapsed(s, now), now, s.index + 1);
}

/** Back: restarts the block on now, or, within its first seconds, goes to the block before. */
export function backBlock(r: SessionRun, now: number): SessionRun {
  const s = settle(r, now);
  if (isDone(s)) return s;
  const played = blockElapsed(s, now);
  const to = played >= BACK_RESTART_MS || s.index === 0 ? s.index : s.index - 1;
  return leave(s, played, now, to);
}

/** A new draw for one block (the re-roll); never the same as the one on show. */
export function rerollBlock(r: SessionRun, blockId: string, rng: Rng): SessionRun {
  const b = r.plan.find((x) => x.id === blockId);
  if (!b) return r;
  return { ...r, draws: { ...r.draws, [blockId]: drawFor(b.module, rng, r.draws[blockId]) } };
}

/** The run with one pending segment written (removed from the queue). */
export const withoutSegment = (r: SessionRun, seg: Segment): SessionRun => ({ ...r, pending: r.pending.filter((p) => p !== seg && !(p.blockId === seg.blockId && p.at === seg.at && p.ms === seg.ms)) });

/** Minutes played so far, finished segments plus the block on now. */
export const minutesPlayed = (r: SessionRun, now: number): number => Math.round((r.playedMs + blockElapsed(r, now)) / MIN);

/**
 * The log event for a played segment: the existing `played` event, whole
 * minutes (rounded, at least 1). Null for a segment under a minute.
 */
export function segmentRecord(seg: Segment): Validation<EventBody> | null {
  if (seg.ms < MIN_SEGMENT_MS) return null;
  return validateBody({ type: 'played', minutes: Math.max(1, Math.round(seg.ms / MIN)) });
}

// ---------------------------------------------------------------- streak --

/**
 * Practice days in a row, from activity times (epoch ms): counted back from
 * today, or from yesterday if nothing is in yet today (the streak is still
 * alive until the day is over).
 */
export function streakDays(ats: readonly number[], dayStart: DayStart, now: number): number {
  const days = new Set(ats.map((t) => practiceDay(t, dayStart)));
  let day = practiceDay(now, dayStart);
  if (!days.has(day)) day = addDays(day, -1);
  let n = 0;
  while (days.has(day)) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

// ---------------------------------------------------------------- saving --

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const MAX_MS = 4 * 60 * MIN;
const MAX_AT = 8.64e15;

function parseDraw(v: unknown, module: SessionModule): Draw | null {
  if (!isObj(v)) return null;
  try {
    if (module === 'metronome' && isObj(v.suggestion) && (WORKOUTS as readonly unknown[]).includes(v.mode)) {
      const s = v.suggestion;
      if (!METRONOME_WORKOUTS.some((w) => w.id === s.workout) || !(KEYS as readonly unknown[]).includes(s.key)) return null;
      return metronomeDraw(metronomeSuggestion(s.workout as WorkoutId, s.key as MetronomeSuggestion['key']), v.mode as Workout);
    }
    if (module === 'ear' && isObj(v.suggestion)) {
      const s = v.suggestion;
      if (!(EAR_GUITARS as readonly unknown[]).includes(s.guitar) || !(EAR_SOURCES as readonly unknown[]).includes(s.source)) return null;
      const e = earSuggestion(s.guitar as EarSuggestion['guitar'], s.source as EarSuggestion['source']);
      return { kind: 'ear', suggestion: e, text: e.text };
    }
    if (module === 'improv' && isObj(v.suggestion)) {
      const s = v.suggestion;
      if (!(IMPROV_GUITARS as readonly unknown[]).includes(s.guitar) || !Number.isInteger(s.chords) || (s.chords as number) < IMPROV_CHORDS.min || (s.chords as number) > IMPROV_CHORDS.max) return null;
      const i = improvSuggestion(s.guitar as ImprovSuggestion['guitar'], s.chords as number);
      return { kind: 'improv', suggestion: i, text: i.text };
    }
    // A songwriting block saved before round 3 carried a prompt; it is a timer now, so whatever it held is dropped.
    if (module === 'songwriting') return { kind: 'songwriting', text: '' };
  } catch {
    return null;
  }
  return null;
}

/**
 * A saved run, checked before use. Anything wrong (not an object, another day,
 * bad numbers, a draw that no longer exists) gives null, and the app starts a
 * fresh run: a saved run is a convenience; the log is the record. Draws are
 * rebuilt from their parts, never trusted as saved.
 */
export function parseSessionRun(raw: unknown, day: string): SessionRun | null {
  if (!isObj(raw) || raw.v !== 1 || raw.day !== day || !finite(raw.round, 1, 1000) || !Number.isInteger(raw.round)) return null;
  if (!Array.isArray(raw.plan) || raw.plan.length < 1 || raw.plan.length > 20 || !isObj(raw.draws) || !Array.isArray(raw.pending) || raw.pending.length > 100) return null;
  const plan: PlanBlock[] = [];
  const draws: Record<string, Draw> = {};
  for (const b of raw.plan) {
    if (!isObj(b) || typeof b.id !== 'string' || b.id.length > 40 || !(SESSION_MODULES as readonly unknown[]).includes(b.module)) return null;
    if (!finite(b.part, 1, 20) || !finite(b.parts, 1, 20) || !finite(b.ms, 1000, MAX_MS) || plan.some((x) => x.id === b.id)) return null;
    const module = b.module as SessionModule;
    const d = parseDraw(raw.draws[b.id], module);
    if (!d) return null;
    plan.push({ id: b.id, module, part: b.part, parts: b.parts, ms: b.ms });
    draws[b.id] = d;
  }
  if (!finite(raw.index, 0, plan.length) || !Number.isInteger(raw.index) || typeof raw.started !== 'boolean') return null;
  if (!finite(raw.elapsedMs, 0, MAX_MS) || !(raw.runningSince === null || finite(raw.runningSince, 0, MAX_AT)) || !finite(raw.playedMs, 0, 24 * 60 * MIN)) return null;
  const pending: Segment[] = [];
  for (const s of raw.pending) {
    if (!isObj(s) || typeof s.blockId !== 'string' || !plan.some((b) => b.id === s.blockId) || !finite(s.ms, 0, MAX_MS) || !finite(s.at, 0, MAX_AT)) return null;
    pending.push({ blockId: s.blockId, module: plan.find((b) => b.id === s.blockId)!.module, ms: s.ms, at: s.at });
  }
  const index = raw.index as number;
  const elapsedMs = index < plan.length ? Math.min(raw.elapsedMs as number, plan[index]!.ms) : 0;
  return { v: 1, day, round: raw.round as number, plan, draws, started: raw.started as boolean, index, elapsedMs, runningSince: index < plan.length ? (raw.runningSince as number | null) : null, playedMs: raw.playedMs as number, pending };
}
