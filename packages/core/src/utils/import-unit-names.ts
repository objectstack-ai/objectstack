// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44370] Which unit an import cell names. A unit code column stores a code
 * (`H87`); a person's spreadsheet holds "piece" or "kg". This reads such a
 * cell into the code, for import cells only: the write door takes codes and
 * nothing else (ADR-0158 U4, U5), and the value stored is always the code.
 *
 * A code comes first: exactly as written, standard or the organization's own,
 * it is itself, also when it is another unit's name. A retired code too, so
 * the engine gives its own answer about it; and one the importing person may
 * not read, asked by the code alone. Any other cell is held to both of
 * these together, so one unit's name and another's symbol are two units:
 *
 *  - A name: the standard unit's in English or in the importing person's
 *    language, or the label the organization gave its own unit. Case, outer
 *    spaces and repeated spaces do not count.
 *  - A published symbol of a standard unit (`STANDARD_UNIT_SYMBOLS`), in its
 *    exact case: `Mg` is not `mg`.
 *
 * Only units the column can hold are candidates: not a retired one, and, on a
 * column bound to a dimension, only that dimension's. Two units answer
 * `ambiguous` with both codes. None answers nothing, and the cell goes on
 * unchanged for the engine to judge. Where the organization's units are not
 * known, no name or symbol is read at all: the cell may be a code or a label
 * of one of them.
 *
 * Names and symbols are compared in Unicode's NFKC form, so a full-width
 * `ｋｇ` is `kg` and `m2` is `m²`.
 */

import { ORGANIZATION_UNIT_CODE_PATTERN, STANDARD_UNITS, STANDARD_UNIT_NAMES, STANDARD_UNIT_SYMBOLS, standardUnitOf } from '@objectstack/spec/data';
import type { ValidationMessageTranslator } from '@objectstack/spec/system';

/** The unit one cell names. Neither key: it names none. */
export interface UnitMatch {
  code?: string;
  /** The codes of every unit the cell names, when there is more than one. */
  ambiguous?: readonly string[];
}

/** Reads a unit code column's cell. `dimension` is the one the column is bound to. */
export type UnitResolver = (cell: string, dimension?: string) => Promise<UnitMatch>;

interface UnitCandidate {
  readonly code: string;
  readonly dimension: string;
  readonly names: readonly string[];
  readonly symbols: readonly string[];
}

const ORGANIZATION_UNIT_CODE = new RegExp(ORGANIZATION_UNIT_CODE_PATTERN);

const symbolKey = (text: string): string => text.normalize('NFKC').trim();
const nameKey = (text: string): string => symbolKey(text).replace(/\s+/g, ' ').toLowerCase();

/** The platform's name of a standard unit in `locale`, served as `messages.standardUnit<CODE>`; `undefined` on a miss. */
function translatedName(code: string, locale: string | undefined, translate: ValidationMessageTranslator | undefined): string | undefined {
  if (!locale || !translate) return undefined;
  const key = `messages.standardUnit${code}`;
  try {
    const name = translate(key, locale);
    return typeof name === 'string' && name !== key ? name : undefined;
  } catch {
    return undefined;
  }
}

/** A standard unit's name as an import in `locale` reads it: the platform's in that language, else the English one. */
export function importUnitName(code: string, locale: string | undefined, translate: ValidationMessageTranslator | undefined): string | undefined {
  return translatedName(code, locale, translate) ?? STANDARD_UNIT_NAMES[code];
}

/**
 * A {@link UnitResolver} for one import. `readOrganizationUnits` answers the
 * organization's `sys_unit` rows as the importing person reads them, or
 * `undefined` when they are not known; it is called at most once, at the first
 * cell that is no standard code. That person's rights may leave out a unit or
 * its code, so `isOrganizationCode` answers, whatever they may read, whether a
 * cell is a code of the organization. It is asked once per cell that has the
 * shape of one and would otherwise be read as a name or symbol.
 */
export function createUnitResolver(opts: {
  locale?: string;
  translate?: ValidationMessageTranslator;
  readOrganizationUnits: () => Promise<ReadonlyArray<Record<string, unknown>> | undefined>;
  isOrganizationCode: (code: string) => Promise<boolean>;
}): UnitResolver {
  const asked = new Map<string, Promise<boolean>>();
  const isUnseenCode = (cell: string): Promise<boolean> => {
    let answer = asked.get(cell);
    if (!answer) asked.set(cell, (answer = opts.isOrganizationCode(cell)));
    return answer;
  };
  let loaded: Promise<{ ownCodes: ReadonlySet<string>; candidates: readonly UnitCandidate[] } | undefined> | undefined;
  const load = async () => {
    const own = await opts.readOrganizationUnits();
    if (!own) return undefined;
    const candidates: UnitCandidate[] = Object.entries(STANDARD_UNITS).map(([code, { dimension }]) => ({
      code,
      dimension,
      names: [STANDARD_UNIT_NAMES[code], translatedName(code, opts.locale, opts.translate)]
        .flatMap((name) => (name ? [nameKey(name)] : [])),
      symbols: (STANDARD_UNIT_SYMBOLS[code] ?? []).map(symbolKey),
    }));
    const ownCodes = new Set<string>();
    for (const row of own) {
      const { code, label, dimension, retired } = row;
      if (typeof code !== 'string') continue;
      ownCodes.add(code);
      // SQLite answers a boolean column as 0 or 1.
      if (retired === true || retired === 1 || typeof label !== 'string') continue;
      candidates.push({ code, dimension: String(dimension ?? ''), names: [nameKey(label)], symbols: [] });
    }
    return { ownCodes, candidates };
  };
  return async (cell, dimension) => {
    if (standardUnitOf(cell)) return { code: cell };
    const units = await (loaded ??= load());
    if (!units) return {};
    const { ownCodes, candidates } = units;
    if (ownCodes.has(cell)) return { code: cell };
    const name = nameKey(cell);
    const symbol = symbolKey(cell);
    if (name === '') return {};
    const codes = candidates
      .filter((unit) => dimension === undefined || unit.dimension === dimension)
      .filter((unit) => unit.names.includes(name) || unit.symbols.includes(symbol))
      .map((unit) => unit.code);
    if (codes.length === 0) return {};
    if (ORGANIZATION_UNIT_CODE.test(cell) && await isUnseenCode(cell)) return { code: cell };
    return codes.length === 1 ? { code: codes[0] } : { ambiguous: codes };
  };
}
