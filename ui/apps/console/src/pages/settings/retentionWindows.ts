// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the Data Retention page (`lifecycle` settings) knows about the objects
 * its rows name (objectstack#47390): each object's own retention, read off the
 * `lifecycle` block its definition already carries, and which edits would make
 * the sweep erase records sooner than it does today.
 *
 * The rules mirror `LifecycleService` (`@objectstack/objectql`), which stays
 * the only thing that erases anything:
 *
 *  - `maxAge` replaces `retention.maxAge`, counted from `created_at`;
 *    `expireAfter` replaces `ttl.expireAfter`, counted from `ttl.field`.
 *  - A window the object does not declare is never read, so an override of it
 *    does nothing. The recycle bin is the case that matters: each entry carries
 *    its own deadline (`ttl` on `purge_after`, zero hours after it, ADR-0148
 *    D3), so an override can only keep an entry longer.
 *  - With `archive` there is one window, and its records are copied to the
 *    archive before they leave the table.
 *  - Rotation with no other window is bounded by its shards.
 *
 * Not readable here: a minimum a platform feature registers at run time
 * (`registerRetentionFloor`). A shorter override is then ignored by the sweep,
 * so the confirm says a period below a platform minimum is not applied.
 *
 * @module
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMetadata } from '@object-ui/app-shell';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import type { SettingsMapFacts } from './SettingsMapField';
import type { Specifier } from './types';

export const LIFECYCLE_NAMESPACE = 'lifecycle';
export const RETENTION_OVERRIDES_KEY = 'retention_overrides';
/** The `lifecycle` maps whose keys are object names. */
const OBJECT_KEYED_MAPS: ReadonlySet<string> = new Set([RETENTION_OVERRIDES_KEY, 'quotas']);
const RECYCLE_BIN_OBJECT = 'sys_recycle_bin';

export const RETENTION_WINDOWS = ['maxAge', 'expireAfter'] as const;
export type RetentionWindowName = (typeof RETENTION_WINDOWS)[number];

const UNIT_MS = { h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000, y: 365 * 86_400_000 } as const;
const INTL_UNIT = { h: 'hour', d: 'day', w: 'week', y: 'year' } as const;
const SHARD_LITERAL_DAYS: Record<string, number> = { day: 1, week: 7, month: 30 };

/** One window an object declares. */
export interface DeclaredWindow {
  /** The duration literal, as declared (`'90d'`). */
  period: string;
  /** The date field it is counted from. */
  from: string;
  /** What happens to a record past it. */
  outcome: 'erase' | 'archive';
  /** Only records that meet the declared `onlyWhen` are touched. */
  conditional: boolean;
}

export type DeclaredWindows = Partial<Record<RetentionWindowName, DeclaredWindow>>;

/** One window that an edit makes end sooner. */
export interface ShortenedWindow {
  object: string;
  /** Absent when the object's own retention could not be read, so the effect is unknown. */
  change?: { window: DeclaredWindow; before: string; after: string };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A duration literal's length in ms, or `undefined` for anything the server's grammar refuses. */
export function periodMs(literal: unknown): number | undefined {
  const m = typeof literal === 'string' ? /^(\d+)([hdwy])$/.exec(literal) : null;
  return m ? Number(m[1]) * UNIT_MS[m[2] as keyof typeof UNIT_MS] : undefined;
}

/** A duration literal in the reader's language: `'90d'` as "90 days". */
export function periodText(literal: string, language: string): string {
  const unit = literal.slice(-1) as keyof typeof INTL_UNIT;
  return new Intl.NumberFormat(language, { style: 'unit', unit: INTL_UNIT[unit], unitDisplay: 'long' }).format(
    Number(literal.slice(0, -1)),
  );
}

/** The windows an object's `lifecycle` block declares, by the override that replaces each. */
export function declaredWindows(lifecycle: unknown): DeclaredWindows {
  const out: DeclaredWindows = {};
  if (!isRecord(lifecycle)) return out;
  const { ttl, retention, archive, storage } = lifecycle;
  const add = (name: RetentionWindowName, period: unknown, from: unknown, rest: Omit<DeclaredWindow, 'period' | 'from'>) => {
    if (periodMs(period) !== undefined && typeof from === 'string') out[name] = { period: period as string, from, ...rest };
  };
  if (isRecord(archive)) {
    const rest = { outcome: 'archive', conditional: false } as const;
    if (isRecord(ttl)) add('expireAfter', ttl.expireAfter, ttl.field, rest);
    else add('maxAge', archive.after, 'created_at', rest);
    return out;
  }
  if (isRecord(ttl)) {
    add('expireAfter', ttl.expireAfter, ttl.field, { outcome: 'erase', conditional: ttl.onlyWhen !== undefined });
  }
  if (isRecord(retention)) {
    add('maxAge', retention.maxAge, 'created_at', { outcome: 'erase', conditional: retention.onlyWhen !== undefined });
  } else if (!isRecord(ttl) && isRecord(storage) && storage.strategy === 'rotation') {
    const days = Number(storage.shards) * (SHARD_LITERAL_DAYS[String(storage.unit)] ?? NaN);
    add('maxAge', `${days}d`, 'created_at', { outcome: 'erase', conditional: false });
  }
  return out;
}

function overrideOf(value: unknown, object: string, window: RetentionWindowName): string | undefined {
  const entry = isRecord(value) ? value[object] : undefined;
  const literal = isRecord(entry) ? entry[window] : undefined;
  return periodMs(literal) === undefined ? undefined : (literal as string);
}

/**
 * The windows that end sooner under `next` than under `prev`, two values of
 * `retention_overrides`. The window in force is the override, else the
 * object's own, so removing a longer override counts as shortening. An object
 * whose definition is not in hand is reported without a `change` whenever its
 * own window decides the answer: the page asks rather than guesses.
 */
export function shortenedWindows(
  prev: unknown,
  next: unknown,
  windowsOf: (object: string) => DeclaredWindows | undefined,
): ShortenedWindow[] {
  const out: ShortenedWindow[] = [];
  for (const object of new Set([...objectNames(prev), ...objectNames(next)])) {
    const own = windowsOf(object);
    if (own === undefined) {
      const unsure = RETENTION_WINDOWS.some((name) => {
        const before = overrideOf(prev, object, name);
        const after = overrideOf(next, object, name);
        if (before === after) return false;
        return before === undefined || after === undefined || periodMs(after)! < periodMs(before)!;
      });
      if (unsure) out.push({ object });
      continue;
    }
    for (const name of RETENTION_WINDOWS) {
      const window = own[name];
      if (!window) continue;
      const before = overrideOf(prev, object, name) ?? window.period;
      const after = overrideOf(next, object, name) ?? window.period;
      if (periodMs(after)! < periodMs(before)!) out.push({ object, change: { window, before, after } });
    }
  }
  return out;
}

export function objectNames(value: unknown): string[] {
  return isRecord(value) ? Object.keys(value) : [];
}

export interface RetentionPage {
  /** What a map row shows beside its cells, or `undefined` for a setting of another kind. */
  factsFor: (spec: Specifier) => SettingsMapFacts | undefined;
  /** The windows a save of `next` over `prev` would shorten, reading any definition not yet in hand. */
  shortenedBy: (prev: unknown, next: unknown) => Promise<ShortenedWindow[]>;
  objectName: (object: string) => string;
  fieldName: (object: string, field: string) => string;
}

/**
 * The retention facts for one settings page. `shown` is the value of
 * `retention_overrides` on screen; the definitions of the objects it names are
 * read by name. Inert on every other namespace.
 */
export function useRetentionPage(namespace: string, specifiers: readonly Specifier[], shown: unknown): RetentionPage {
  const { t, language } = useObjectTranslation();
  const { objectPluralLabel, fieldLabel } = useObjectLabel();
  const { getItem } = useMetadata();
  const active = namespace === LIFECYCLE_NAMESPACE;
  const [definitions, setDefinitions] = useState<ReadonlyMap<string, Record<string, unknown>>>(new Map());

  const read = useCallback(
    async (names: readonly string[]) => {
      const found = await Promise.all(
        names.map(async (name) => [name, await getItem('object', name).catch(() => null)] as const),
      );
      const known = new Map<string, Record<string, unknown>>();
      for (const [name, definition] of found) if (isRecord(definition)) known.set(name, definition);
      return known;
    },
    [getItem],
  );

  const wanted = active ? objectNames(shown).join('\n') : '';
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void read(wanted.split('\n')).then((known) => {
      if (live) setDefinitions((held) => new Map([...held, ...known]));
    });
    return () => {
      live = false;
    };
  }, [wanted, read]);

  return useMemo<RetentionPage>(() => {
    const labels = new Map<string, string>();
    if (active) {
      for (const spec of specifiers) {
        if (!OBJECT_KEYED_MAPS.has(spec.key ?? '')) continue;
        for (const o of spec.options ?? []) if (typeof o.label === 'string') labels.set(String(o.value), o.label);
      }
    }
    const objectName = (object: string) => objectPluralLabel({ name: object, label: labels.get(object) ?? object });
    const fieldName = (object: string, field: string) => {
      const fields = definitions.get(object)?.fields;
      const declared = isRecord(fields) && isRecord(fields[field]) ? (fields[field] as { label?: unknown }).label : undefined;
      return fieldLabel(object, field, typeof declared === 'string' ? declared : field);
    };
    const cell = (object: string, column: string, value: unknown): { text: string; unused?: boolean } | undefined => {
      const definition = definitions.get(object);
      if (!definition) return undefined;
      const window = declaredWindows(definition.lifecycle)[column as RetentionWindowName];
      if (!window) {
        return value === undefined
          ? { text: t('console.settingsView.retentionNotUsed'), unused: true }
          : { text: t('console.settingsView.retentionNoEffect') };
      }
      const period = periodText(window.period, language);
      if (column === 'maxAge') return { text: t('console.settingsView.retentionDefault', { period }) };
      const date = fieldName(object, window.from);
      return {
        text:
          periodMs(window.period) === 0
            ? t('console.settingsView.retentionDefaultAtDate', { date })
            : t('console.settingsView.retentionDefaultFromDate', { period, date }),
      };
    };
    return {
      factsFor: (spec) => {
        if (!active || !OBJECT_KEYED_MAPS.has(spec.key ?? '')) return undefined;
        if (spec.key !== RETENTION_OVERRIDES_KEY) return { keyLabel: objectName };
        return {
          keyLabel: objectName,
          cell,
          rowNote: (object) => (object === RECYCLE_BIN_OBJECT ? t('console.settingsView.retentionRecycleBin') : undefined),
        };
      },
      shortenedBy: async (prev, next) => {
        const names = [...new Set([...objectNames(prev), ...objectNames(next)])];
        const known = new Map([...definitions, ...(await read(names.filter((n) => !definitions.has(n))))]);
        return shortenedWindows(prev, next, (object) => {
          const definition = known.get(object);
          return definition && declaredWindows(definition.lifecycle);
        });
      },
      objectName,
      fieldName,
    };
  }, [active, specifiers, definitions, read, t, language, objectPluralLabel, fieldLabel]);
}
