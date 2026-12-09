/**
 * The daily session's screens (Blake Zuniga, 2026-12-08): 45 minutes of
 * hands-on guitar, no flashcards. Opening the app shows what to do now (the
 * first module, big, with today's three blocks) and one big Start across the
 * bottom half. The player is one colour block per module that changes colour
 * by itself when the next block starts, what to do now in the middle, a small
 * "up next" strip, back / pause / skip, and the timer at the bottom. Nothing
 * scrolls. Then "Session done", the minutes played and the streak.
 *
 * All rules live in src/daily-session.ts; this file only draws them, keeps
 * the run on this device between taps and reloads, and hands each played
 * segment to the app's pinned log path (deps.logPlayed: main.ts record(), the
 * same `played` event as the "I played" button). Metronome reps are written by
 * the metronome module through the module contract (logSession); songwriting
 * takes by the recorder (its own module, through the contract).
 */
import { clock, practiceDay, runModule, seededRng } from '../../src/index.ts';
import type { EventBody, Library, ModuleHost, Validation } from '../../src/index.ts';
import {
  backBlock,
  blockRemaining,
  checkSessionConfig,
  CLICK_LABEL,
  CLEAN_REPS_TO_STEP,
  clickConfig,
  currentBlock,
  isDone,
  isRunning,
  MODULE_LABEL,
  moduleMinutes,
  newSessionRun,
  nextBlock,
  parseSessionRun,
  pauseSession,
  planSession,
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
} from '../../src/daily-session.ts';
import type { Draw, PlanBlock, SessionConfig, SessionRun, TempoSuggestion } from '../../src/daily-session.ts';
import { MetronomePlayer } from '../../src/modules/metronome/player.ts';
import { addExercise, exercises, loadPrefs, logSession, MIN_SESSION_MS, tempoHistory } from '../../src/modules/metronome/practice.ts';
import { IMPROV_LIMITS } from '../../src/modules/recorder/core.ts';
import type { ImprovPrompt } from '../../src/modules/recorder/core.ts';
import { hook } from '../shared/hooks.ts';
import type { Hook } from '../shared/hooks.ts';

const $ = <T extends HTMLElement = HTMLElement>(name: Hook) => hook<T>(name);
const MIN = 60_000;
const EAR_TEXT = "Train your ear with today's combination: find a recording like it and learn a part by ear.";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface SessionDeps {
  readonly library: () => Library;
  /** The run lives under this key (per account on this device). */
  readonly storageKey: () => string;
  readonly say: (s: string) => void;
  /** The metronome module's own host (reps are its reviews, through the contract). */
  readonly metronome: ModuleHost;
  /** Writes a played segment through the app's pinned engine path. Throws if the log did not take it. */
  readonly logPlayed: (r: Validation<EventBody>) => Promise<void>;
  /** Saves the session's minutes as settings (the settings-set path). True when saved. */
  /** Where this device keeps the session's minutes (localStorage; never the log, so older app versions are unaffected). */
  readonly configKey: () => string;
  /** The recorder: a take saved with the prompt, like a songwriting block's takes. */
  readonly recorder: { readonly start: (p: ImprovPrompt) => Promise<void>; readonly stop: () => void; readonly recording: () => boolean };
  /** Opens the full Ear training screen. */
  readonly openEar: () => void;
  /** Whether the session screen is the one on show. */
  readonly shown: () => boolean;
  /** Redraws the app (after a metronome rep was logged). */
  readonly afterChange: () => Promise<void>;
}

export function setupSession(deps: SessionDeps) {
  const host = deps.metronome;
  const player = new MetronomePlayer();
  let run: SessionRun | null = null;
  let seed = Date.now() % 2 ** 31;
  const rng = () => seededRng((seed = (seed * 48271 + 11) % 2 ** 31 || 1));
  /** The click's current rep (for Clean / Sloppy). */
  let rep: { blockId: string; startedAt: number } | null = null;
  /** A short message on the card (a rep logged, a refusal), until the block changes. */
  let message: { blockId: string; text: string } | null = null;
  /** When the songwriting take started recording here. */
  let recordingSince: number | null = null;
  let shownBlock: string | null = null;

  const lib = () => deps.library();
  const today = () => practiceDay(Date.now(), lib().settings.dayStart);
  const config = () => {
    try {
      return sessionConfig(JSON.parse(localStorage.getItem(deps.configKey()) ?? 'null'));
    } catch {
      return sessionConfig(null);
    }
  };

  // ------------------------------------------------------------ the run --

  function load(): SessionRun | null {
    try {
      return parseSessionRun(JSON.parse(localStorage.getItem(deps.storageKey()) ?? 'null'), today());
    } catch {
      return null;
    }
  }
  function save() {
    try {
      if (run) localStorage.setItem(deps.storageKey(), JSON.stringify(run));
    } catch {
      /* private mode: the run just isn't kept */
    }
  }
  const samePlan = (a: readonly PlanBlock[], b: readonly PlanBlock[]) => a.length === b.length && a.every((x, i) => x.id === b[i]!.id && x.ms === b[i]!.ms);

  /** Today's run: the saved one, or a fresh one; one not started yet follows the settings. */
  function latest(): SessionRun {
    let r = run && run.day === today() ? run : load();
    if (!r) r = newSessionRun(today(), config(), rng());
    else if (!r.started && !samePlan(r.plan, planSession(config()))) r = newSessionRun(today(), config(), rng(), r.round);
    if (r !== run) {
      run = r;
      save();
    }
    return r;
  }

  /** After any change to the run: save it, let go of the last block's tools if the block changed, write what was played, redraw. */
  function apply(next: SessionRun, stopTools = false) {
    const before = run ? currentBlock(run)?.id ?? null : null;
    run = next;
    save();
    if (stopTools || before !== (currentBlock(next)?.id ?? null)) leaveBlock();
    void flush();
    render();
    void holdScreen(isRunning(next));
  }

  /** Stops the click and any take being recorded (pause, skip, back, and the move to the next block). */
  function leaveBlock() {
    if (player.playing) player.stop();
    rep = null;
    if (recordingSince !== null || deps.recorder.recording()) deps.recorder.stop();
    recordingSince = null;
  }

  let flushing = false;
  /** Writes the played segments to the log, oldest first; one that fails stays queued for the next try. */
  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      for (;;) {
        const seg = run?.pending[0];
        if (!run || !seg) break;
        const event = segmentRecord(seg);
        if (event) {
          try {
            await deps.logPlayed(event);
          } catch (e) {
            deps.say(`Session time not saved yet (${errorText(e)}); trying again soon.`);
            break;
          }
        }
        run = withoutSegment(run, seg);
        save();
      }
    } finally {
      flushing = false;
    }
  }

  // --------------------------------------------------------- the clock --

  /** Once a second: the auto-advance (settle), then the clock. Time itself counts by the wall clock. */
  function tick() {
    const r = run ?? latest();
    if (!r.started || isDone(r)) return;
    const next = settle(r, Date.now());
    if (next !== r) {
      const done = isDone(next);
      apply(next);
      if (done) void holdScreen(false);
      return;
    }
    if (deps.shown()) renderClock();
  }
  window.setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      tick();
      void holdScreen(run !== null && isRunning(run));
    }
  });

  let lock: WakeLockSentinel | null = null;
  /** Keeps the screen on while the session runs (Screen Wake Lock); without it nothing changes. */
  async function holdScreen(on: boolean) {
    if (!on) {
      const l = lock;
      lock = null;
      if (l && !l.released) await l.release().catch(() => undefined);
      return;
    }
    const wakeLock = (navigator as { wakeLock?: WakeLock }).wakeLock;
    if (lock || !wakeLock || document.visibilityState !== 'visible') return;
    try {
      lock = await wakeLock.request('screen');
      lock.addEventListener('release', () => (lock = null));
    } catch {
      lock = null; /* refused: the timer still counts by the clock */
    }
  }

  // ----------------------------------------------------------- drawing --

  const drawOf = (r: SessionRun, b: PlanBlock | null): Draw | null => (b ? (r.draws[b.id] ?? null) : null);

  /** The metronome's progression for a workout: from its own exercise's reps (none yet: the default tempo). */
  function tempoFor(d: Draw): TempoSuggestion {
    if (d.kind !== 'metronome' || !host.enabled) return suggestTempo([]);
    const { cardId } = sessionExercise(d.suggestion.workout);
    try {
      if (!exercises(host).some((e) => e.cardId === cardId)) return suggestTempo([]);
      return suggestTempo(tempoHistory(host.reviews(cardId)));
    } catch {
      return suggestTempo([]);
    }
  }

  /** "Scales in A" for a metronome block; the draw's own words otherwise (short, for the up-next strip and the opening screen). */
  const shortText = (d: Draw | null) => (!d ? '' : d.kind === 'metronome' ? d.text : d.kind === 'ear' ? d.text : d.prompt.text.length > 60 ? `${d.prompt.text.slice(0, 58)}…` : d.prompt.text);

  function renderHome(r: SessionRun) {
    const total = Math.round(r.plan.reduce((s, b) => s + b.ms, 0) / MIN);
    $('session-day').textContent = r.round > 1 ? `Session ${r.round} today · ${total} min` : `Today · ${total} min`;
    const first = r.plan[0]!;
    const minutes = moduleMinutes(r.plan);
    const firstMinutes = minutes.find((m) => m.module === first.module)?.minutes ?? 0;
    $('session-now').dataset.module = first.module;
    $('session-now-title').textContent = `${MODULE_LABEL[first.module]} · ${firstMinutes} min`;
    const d = drawOf(r, first);
    $('session-now-detail').textContent = d?.kind === 'metronome' && first.parts > 1 ? `${first.parts} × ${clock(first.ms)} · first: ${d.text}` : shortText(d);
    $('session-plan').replaceChildren(
      ...minutes.map((m) => {
        const li = document.createElement('li');
        li.dataset.zg = 'session-plan-item';
        li.dataset.module = m.module;
        li.textContent = `${MODULE_LABEL[m.module]} · ${m.minutes} min`;
        return li;
      }),
    );
  }

  function renderPlayer(r: SessionRun) {
    const b = currentBlock(r)!;
    const d = drawOf(r, b)!;
    if (shownBlock !== b.id) {
      shownBlock = b.id;
      if (message?.blockId !== b.id) message = null;
    }
    $('session-player').dataset.module = b.module;
    $('session-kind').textContent = b.parts > 1 ? `${MODULE_LABEL[b.module]} · ${b.part} of ${b.parts}` : MODULE_LABEL[b.module];
    const title = $('session-title');
    const click = $<HTMLButtonElement>('session-click');
    const clean = $<HTMLButtonElement>('session-clean');
    const sloppy = $<HTMLButtonElement>('session-sloppy');
    click.hidden = clean.hidden = sloppy.hidden = d.kind !== 'metronome';
    $('session-tool').hidden = d.kind !== 'ear';
    $('session-record').hidden = d.kind !== 'songwriting';
    let note = '';
    if (d.kind === 'metronome') {
      const t = tempoFor(d);
      title.textContent = d.suggestion.text;
      $('session-detail').textContent = `${CLICK_LABEL[d.mode]} · ${t.tempo} BPM`;
      note =
        t.best === null
          ? 'No clean rep yet on this workout. Play it, then tap Clean or Sloppy.'
          : t.stepUp
            ? `Best clean ${t.best} BPM, ${t.cleanAtBest} clean reps there: try ${t.tempo} BPM.`
            : `Best clean ${t.best} BPM · ${t.cleanAtBest} of ${CLEAN_REPS_TO_STEP} clean reps there.`;
      click.textContent = player.playing ? 'Stop click' : 'Start click';
      click.setAttribute('aria-pressed', String(player.playing));
    } else if (d.kind === 'ear') {
      title.textContent = d.text;
      $('session-detail').textContent = EAR_TEXT;
      note = d.suggestion.alternative;
    } else {
      title.textContent = d.prompt.text;
      $('session-detail').textContent = 'Record your take: it is saved with your takes.';
      renderRecord();
    }
    title.toggleAttribute('data-long', title.textContent.length > 40);
    $('session-note').textContent = message?.blockId === b.id ? message.text : note;
    $<HTMLButtonElement>('session-reroll').disabled = recordingSince !== null;
    const n = nextBlock(r);
    const nd = drawOf(r, n);
    $('session-next').textContent = n ? `Up next · ${MODULE_LABEL[n.module]}${nd?.kind === 'metronome' ? ` · ${nd.suggestion.text}` : ''} · ${clock(n.ms)}` : 'Up next · Session done';
    if (n) $('session-next').dataset.module = n.module;
    else delete $('session-next').dataset.module;
    renderClock();
  }

  function renderRecord() {
    const btn = $('session-record');
    const on = recordingSince !== null && deps.recorder.recording();
    btn.textContent = on ? `Stop recording · ${clock(Date.now() - recordingSince!)}` : 'Record a take';
    btn.setAttribute('aria-pressed', String(on));
  }

  /** The clock, the progress line and the pause button: what changes every second. */
  function renderClock() {
    const r = run;
    if (!r || !r.started || isDone(r)) return;
    const now = Date.now();
    const running = isRunning(r);
    const timer = $('session-timer');
    timer.textContent = clock(blockRemaining(r, now));
    timer.dataset.state = running ? 'running' : 'paused';
    const left = r.plan.slice(r.index + 1).reduce((s, b) => s + b.ms, 0) + blockRemaining(r, now);
    $('session-progress').textContent = `Block ${r.index + 1} of ${r.plan.length} · ${Math.ceil(left / MIN)} min left`;
    const pause = $('session-pause');
    pause.textContent = running ? 'Pause' : 'Resume';
    pause.setAttribute('aria-pressed', String(!running));
    if (currentBlock(r)?.module === 'songwriting') renderRecord();
  }

  function renderDone(r: SessionRun) {
    const minutes = Math.round(r.playedMs / MIN);
    $('session-minutes').textContent = `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} played`;
    const l = lib();
    const days = streakDays(l.activity.map((e) => e.at), l.settings.dayStart, Date.now());
    $('session-streak').textContent = days > 0 ? `${days}-day streak` : '';
  }

  function render() {
    const r = latest();
    const view = !r.started ? 'home' : isDone(r) ? 'done' : 'player';
    $('session-home').hidden = view !== 'home';
    $('session-player').hidden = view !== 'player';
    $('session-done').hidden = view !== 'done';
    if (view === 'home') renderHome(r);
    else if (view === 'player') renderPlayer(r);
    else renderDone(r);
    renderSettings();
  }

  function renderSettings() {
    const c = config();
    for (const [h, v] of [['session-set-metronome', c.metronome], ['session-set-blocks', c.metronomeBlocks], ['session-set-ear', c.ear], ['session-set-songwriting', c.songwriting]] as const) {
      const input = $<HTMLInputElement>(h);
      if (document.activeElement !== input && !input.dataset.dirty) input.value = String(v);
    }
  }

  // ------------------------------------------------------------ actions --

  const now = () => Date.now();
  const say = (text: string) => {
    const b = run && currentBlock(run);
    if (b) message = { blockId: b.id, text };
    render();
  };

  async function toggleClick() {
    const r = latest();
    const b = currentBlock(r);
    const d = drawOf(r, b);
    if (!b || d?.kind !== 'metronome') return;
    if (player.playing) {
      player.stop(); // the rep stays, for Clean or Sloppy
      return render();
    }
    try {
      await player.unlock();
    } catch (e) {
      return say(`Audio could not start: ${errorText(e)}`);
    }
    const base = await runModule(host, () => loadPrefs(host));
    if (!base.ok) return say(`Metronome switched off: ${base.error}`);
    player.start(clickConfig(base.value, d.mode, tempoFor(d).tempo), () => render());
    rep = { blockId: b.id, startedAt: now() };
    // The click is part of the session: starting it starts (or resumes) the clock too.
    if (!isRunning(r)) apply(startSession(r, now()));
    else render();
  }

  async function logRep(clean: boolean) {
    const r = latest();
    const b = currentBlock(r);
    const d = drawOf(r, b);
    if (!b || d?.kind !== 'metronome') return;
    const stats = player.stats;
    if (!rep || rep.blockId !== b.id || !stats || stats.bars < 1) return say('Start the click and play a rep first, then tap Clean or Sloppy.');
    const durationMs = Math.round(now() - rep.startedAt);
    if (durationMs < MIN_SESSION_MS) return say('Too short to log: play a few bars first.');
    if (player.playing) player.stop();
    rep = null;
    const ex = sessionExercise(d.suggestion.workout);
    const tempo = Math.round(stats.tempo);
    const out = await runModule(host, async () => {
      const e = await addExercise(host, ex.id, ex.name);
      if (!e.ok) return e;
      return logSession(host, { cardId: ex.cardId, workout: d.mode, startTempo: Math.round(stats.startTempo), tempo, bars: stats.bars, durationMs: Math.min(durationMs, 4 * 60 * MIN), clean });
    });
    if (!out.ok) return say(`Metronome switched off: ${out.error}`);
    if (!out.value.ok) return say(`Not logged: ${out.value.error}`);
    await deps.afterChange();
    say(`Logged ${tempo} BPM (${clean ? 'clean' : 'sloppy'}).`);
  }

  async function toggleRecord() {
    const r = latest();
    const b = currentBlock(r);
    const d = drawOf(r, b);
    if (!b || d?.kind !== 'songwriting') return;
    if (recordingSince !== null && deps.recorder.recording()) {
      deps.recorder.stop();
      recordingSince = null;
      return render();
    }
    const text = d.prompt.text.length > 200 ? `${d.prompt.text.slice(0, 199)}…` : d.prompt.text;
    const minutes = Math.min(IMPROV_LIMITS.minutes.max, Math.max(IMPROV_LIMITS.minutes.min, Math.round(b.ms / MIN)));
    await deps.recorder.start({ prompt: text, takes: 1, minutes });
    recordingSince = deps.recorder.recording() ? now() : null;
    if (recordingSince !== null && !isRunning(latest())) apply(startSession(latest(), now()));
    else render();
  }

  async function saveConfig() {
    const read = (h: Hook) => {
      const v = $<HTMLInputElement>(h).value.trim();
      return v === '' ? NaN : Number(v);
    };
    const c = checkSessionConfig({ metronome: read('session-set-metronome'), ear: read('session-set-ear'), songwriting: read('session-set-songwriting'), metronomeBlocks: read('session-set-blocks') });
    if (!c.ok) {
      $('session-set-note').textContent = `Not saved: ${c.error}.`;
      return;
    }
    let saved = true;
    try {
      localStorage.setItem(deps.configKey(), JSON.stringify(c.value));
    } catch {
      saved = false;
    }
    for (const h of ['session-set-metronome', 'session-set-blocks', 'session-set-ear', 'session-set-songwriting'] as const) delete $(h).dataset.dirty;
    $('session-set-note').textContent = saved ? 'Saved. A session already started keeps its minutes; the next one uses these.' : 'Not saved.';
    render();
  }

  return {
    render,
    /** The run as it is now (tests, and the app's own checks). */
    current: (): SessionRun => latest(),
    tick,
    wire() {
      $('session-start').onclick = () => apply(startSession(latest(), now()));
      $('session-pause').onclick = () => {
        const r = latest();
        apply(isRunning(r) ? pauseSession(r, now()) : startSession(r, now()), isRunning(r));
      };
      $('session-skip').onclick = () => apply(skipBlock(latest(), now()), true);
      $('session-back').onclick = () => apply(backBlock(latest(), now()), true);
      $('session-reroll').onclick = () => {
        const r = latest();
        const b = currentBlock(r) ?? r.plan[0]!;
        message = null;
        apply(rerollBlock(r, b.id, rng()), true);
      };
      $('session-click').onclick = () => void toggleClick();
      $('session-clean').onclick = () => void logRep(true);
      $('session-sloppy').onclick = () => void logRep(false);
      $('session-record').onclick = () => void toggleRecord();
      $('session-tool').onclick = () => deps.openEar();
      $('session-again').onclick = () => {
        const r = latest();
        apply(newSessionRun(today(), config(), rng(), r.round + 1));
      };
      for (const h of ['session-set-metronome', 'session-set-blocks', 'session-set-ear', 'session-set-songwriting'] as const) $(h).oninput = () => ($(h).dataset.dirty = '1');
      $('session-set-save').onclick = () => void saveConfig();
      window.addEventListener('pagehide', () => void holdScreen(false));
    },
  };
}
