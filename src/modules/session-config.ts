/**
 * The daily session's settings as an engine module item (Blake Zuniga, 2026-12-08): minutes per module, how many
 * blocks the metronome's minutes split into, and the block-change cue on/off. One item, written through the module
 * contract, so it syncs to every device (latest write wins) like the metronome's preferences (`mx-prefs`).
 *
 * Why an item, and why older app versions are safe: validate.ts rejects unknown fields in a settings event and an
 * unknown event type, and replica.ts sets such rows aside ("N bad rows set aside"). An `item-set` with any module id
 * and flat string/number/boolean fields is accepted by every build; with no cards it is never served, listed or
 * counted, so an older build holds it and ignores it. Flat fields only (no nesting, no new event shape).
 *
 * The item id is `ds-config` (module `daily-session`): no other module writes a `ds-` item, and the contract refuses
 * a write over an item another module owns, so a collision stops the write rather than overwriting. Only an owner's
 * app creates this host (a band member's app has no session), so a band member never writes it; band.ts shares
 * module `songs` only. Nothing here makes a card, so the Cards, Songs and Record lists, the scheduler and the
 * practice queues never see it.
 */
import type { ModuleHost, ModuleManifest } from '../contract.ts';
import type { Details } from '../model.ts';
import type { Library } from '../project.ts';
import type { Validation } from '../validate.ts';
import { checkSessionConfig, sessionConfig } from '../daily-session.ts';
import type { SessionConfig } from '../daily-session.ts';

export const SESSION_CONFIG: ModuleManifest = Object.freeze({ id: 'daily-session', contract: 1, templates: Object.freeze([]) });
/** Permanent: item ids are never renamed or reused. */
export const SESSION_CONFIG_ITEM = 'ds-config';

/** The item's flat fields. */
export const toFields = (c: SessionConfig): Details => ({ metronome: c.metronome, ear: c.ear, improv: c.improv, songwriting: c.songwriting, metronomeBlocks: c.metronomeBlocks, cue: c.cue });

/**
 * The config an item's fields hold; anything invalid or out of range gives the defaults. An item written before the improv
 * block existed (no `improv` field) reads as saved, with improv at its default of 5: the field is additive.
 */
export const fromFields = (fields: Details): SessionConfig => sessionConfig(fields);

/** The config stored in the log (the library), or null when no device has saved one yet. */
export function storedSessionConfig(library: Pick<Library, 'items'>): SessionConfig | null {
  const item = library.items.get(SESSION_CONFIG_ITEM);
  return item && item.module === SESSION_CONFIG.id ? fromFields(item.fields) : null;
}

/** Saves the config if it changed (checked first: a bad value comes back as an error and never reaches the contract). */
export async function saveSessionConfig(host: ModuleHost, input: Parameters<typeof checkSessionConfig>[0]): Promise<Validation<SessionConfig>> {
  const checked = checkSessionConfig(input);
  if (!checked.ok) return checked;
  const fields = toFields(checked.value);
  const current = host.items().find((i) => i.id === SESSION_CONFIG_ITEM)?.fields;
  const same = current !== undefined && Object.keys(fields).length === Object.keys(current).length && Object.entries(fields).every(([k, v]) => current[k] === v);
  if (!same) await host.addItem(SESSION_CONFIG_ITEM, fields);
  return checked;
}
