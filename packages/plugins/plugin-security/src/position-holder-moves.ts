// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44074] The holders a rename moved (`position-renamed-holder-carry.ts`),
 * recorded while a save runs, so that an undo of the save also moves the
 * holders back.
 *
 * The carry tells {@link noteHolderMoved} each row it moved. A door that may
 * have to take the save back starts a recorder before it and stops it after
 * (`positionHolderMoveRecorderOf`, `@objectstack/core`); with none running a
 * move is not kept. When it stops, each moved row is read once, and it goes
 * back only while it still reads the same: a row somebody changed since is
 * theirs. Only the `position` column is written, as the carry does, and only
 * while the row still names the new position (`expect`), so one re-pointed or
 * removed after that read is not overwritten either.
 *
 * The undo leaves the holders where they are when the old name is in use again.
 * One that this undo itself frees is free by then, because an undo takes the
 * newest save back first.
 *
 * Kept in memory for the length of one request. A process that ends in
 * between has moved the holders and nothing moves them back, as nothing puts
 * back the items the same request saved.
 */

import type { MovedPositionHolders, PositionHolderMoveRecorder } from '@objectstack/core';
import { POSITION_ASSIGNMENT_OBJECT, POSITION_FIELD } from './position-catalog-refusal.js';

const SYSTEM_CTX = { isSystem: true } as const;
/** Ids per `$in` read. */
const READ_SIZE = 200;

interface HolderMovesEngine {
  find(object: string, options?: unknown): Promise<unknown>;
  update(object: string, data: unknown, options?: unknown): Promise<unknown>;
  getSchema?(name: string): unknown;
}

interface HolderMove { readonly id: string; readonly from: string; readonly to: string }

/** What a write answers for a row that no longer has the new name, or is gone. */
const CHANGED_SINCE: ReadonlySet<unknown> = new Set(['CONCURRENT_UPDATE', 'RECORD_NOT_FOUND']);

type NoteMove = (move: HolderMove) => void;

const recording = new WeakMap<object, Set<NoteMove>>();

/** The carry moved this row. */
export function noteHolderMoved(engine: object, move: HolderMove): void {
  for (const note of recording.get(engine) ?? []) note(move);
}

/** The stored columns of the rows, by id: a formula is computed on read, from other rows too. */
async function readRows(engine: HolderMovesEngine, ids: readonly string[]): Promise<Map<string, string>> {
  const fields = (engine.getSchema?.(POSITION_ASSIGNMENT_OBJECT) as { fields?: Record<string, { type?: unknown }> } | undefined)?.fields ?? {};
  const out = new Map<string, string>();
  for (let at = 0; at < ids.length; at += READ_SIZE) {
    const chunk = ids.slice(at, at + READ_SIZE);
    const rows = await engine.find(POSITION_ASSIGNMENT_OBJECT, { where: { id: { $in: chunk } }, limit: chunk.length, context: SYSTEM_CTX });
    for (const row of Array.isArray(rows) ? rows as Array<Record<string, unknown>> : []) {
      const stored = Object.entries(row).filter(([key, value]) => fields[key]?.type !== 'formula' && value !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : 1));
      out.set(String(row.id), JSON.stringify(stored));
    }
  }
  return out;
}

/**
 * The recorder the plugin binds beside its holder counts. `inUse` answers
 * whether a position stands under a name, by the reading the carry judges with.
 */
export function positionHolderMoveRecorder(engine: HolderMovesEngine, inUse: (name: string) => Promise<boolean>): PositionHolderMoveRecorder {
  return (position) => {
    const moves: HolderMove[] = [];
    const note: NoteMove = (move) => { if (move.to === position) moves.push(move); };
    const notes: Set<NoteMove> = recording.get(engine) ?? new Set();
    recording.set(engine, notes.add(note));
    return {
      stop: async (): Promise<MovedPositionHolders> => {
        notes.delete(note);
        // A row that cannot be read back is one nobody can say is unchanged.
        const left = moves.length === 0 ? new Map<string, string>()
          : await readRows(engine, moves.map((move) => move.id)).catch(() => new Map<string, string>());
        const intact = async (): Promise<HolderMove[]> => {
          if (moves.length === 0) return [];
          const now = await readRows(engine, moves.map((move) => move.id));
          return moves.filter(({ id }) => left.has(id) && now.get(id) === left.get(id));
        };
        return {
          count: moves.length,
          from: [...new Set(moves.map((move) => move.from))],
          returnable: async () => {
            const rows = await intact();
            let count = 0;
            for (const name of new Set(rows.map((move) => move.from))) {
              if (!(await inUse(name))) count += rows.filter((move) => move.from === name).length;
            }
            return count;
          },
          moveBack: async () => {
            let back = 0;
            let error: unknown;
            const taken = new Map<string, boolean>();
            try {
              // By old name, so that each name is asked right before its rows are written.
              for (const { id, from, to } of (await intact()).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
                if (!taken.has(from)) taken.set(from, await inUse(from));
                if (taken.get(from)) continue;
                try {
                  // Spelled as a literal (`POSITION_ASSIGNMENT_OBJECT`), so the tenant-audit census reads the object this writes.
                  await engine.update('sys_user_position', { id, [POSITION_FIELD]: from }, { context: SYSTEM_CTX, expect: { [POSITION_FIELD]: to } });
                  back += 1;
                } catch (thrown) {
                  if (!CHANGED_SINCE.has((thrown as { code?: unknown } | null | undefined)?.code)) error ??= thrown;
                }
              }
            } catch (thrown) {
              error = thrown;
            }
            const usedAgain = [...taken].filter(([, used]) => used).map(([name]) => name);
            return { stayed: moves.length - back, ...(usedAgain.length > 0 ? { inUse: usedAgain } : {}), ...(error !== undefined ? { error } : {}) };
          },
        };
      },
    };
  };
}
