// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one definition of `--database-driver`'s choices, derived from the shared
 * driver table (#6969).
 *
 * ## Why this file exists
 *
 * `os start` and `os dev` each declared the flag with a hand-written literal
 * array — `options: ['sqlite', 'sqlite-wasm', 'turso', …]` — and each repeated
 * the same ids a second time inside the flag's `description:` prose. Commit e2798fab7 had
 * just collapsed the platform's driver vocabulary into ONE table in
 * `@objectstack/spec`, so those four literals were a second, third, fourth and
 * fifth statement of it living one package away. That is the shape commit a92b1793c closed
 * for `IMPORT_JOB_MAX_ROWS`, moved to another package.
 *
 * This is NOT a drift FIX: `commands/database-driver-allowlist.pin.test.ts`
 * (#6860) already asserts the flag agrees with what `resolveStorageDefinition`
 * resolves, and it caught a real regression the day commit e2798fab7 landed. Nothing an
 * operator can reach today is wrong. The point is narrower and structural — with
 * one definition, there is no second copy left to drift, so the pin guards an
 * agreement that can no longer be broken by editing one file and not the other.
 *
 * ## Which column, and why it matters that it is this one
 *
 * {@link DATABASE_DRIVER_SELECTION_IDS} — the SELECTION face reduced to canonical
 * spellings. Not `DRIVER_ID_ALIASES` and not `resolveDriverId`: those cover the
 * CONFIG-CONTRACT face, which deliberately includes `contractOnlyAliases`
 * (`sqlite3`, `better-sqlite3`, `mariadb`, `inmemory`) — spellings that resolve a
 * stored datasource's config schema but that neither boot host has ever accepted
 * as a selection. Offering them here would widen the flag on no ruling, and would
 * be a behaviour change wearing a refactor's clothes.
 *
 * Every id in the derived set IS offered, and the two drivers withheld from the
 * flag are withheld exactly the way this note always said they would have to be:
 * on the table's ROW, never subtracted here. The in-memory (mingo) engine was
 * retired as a boot store, and its row in `@objectstack/spec`'s driver table
 * moved `memory`, `mingo` and `in-memory` from its selection aliases to its
 * contract-only ones, so `memory` left `DATABASE_DRIVER_SELECTION_IDS` — and
 * this allowlist and `--help` with it — by derivation, with no line in this
 * file. `mongodb` left the same way.
 *
 * ## A withdrawn spelling is refused in the platform's words
 *
 * oclif's own refusal lists the legal kinds and nothing else, so the operator
 * whose server ran on MongoDB would read that the word is unknown, not that the
 * driver is gone, what replaces it and how the data moves. Those spellings are
 * let past the allowlist and refused in {@link databaseDriverFlag}'s `parse`,
 * with the sentence `OS_DATABASE_DRIVER` gets. They are still refused at parse
 * time and never offered.
 */

import { Errors, Flags } from '@oclif/core';
import { DATABASE_DRIVER_SELECTION_IDS, resolveDriverId } from '@objectstack/spec/data';

/** Does this spelling name a driver the platform has withdrawn, whose refusal says more than the list? */
function namesRetiredDriver(input: string): boolean {
  const id = resolveDriverId(input);
  return id === 'mongodb' || id === 'memory';
}

/** The sentence `OS_DATABASE_DRIVER` gets for the same spelling. Loads the runtime only to refuse. */
async function retiredDriverRefusal(input: string): Promise<string> {
  const { namesRetiredMongodbDriver, retiredMemoryEngineMessage, retiredMongodbDriverMessage } = await import('@objectstack/runtime');
  const message = namesRetiredMongodbDriver(input) ? retiredMongodbDriverMessage : retiredMemoryEngineMessage;
  return message(`--database-driver "${input}"`);
}

/**
 * The enforced `options:` allowlist for `--database-driver`, in the shared
 * table's row order — the same order the hosts' "Supported drivers: …" refusal
 * prints, so `--help` and the refusal an operator hits after mistyping enumerate
 * drivers alike.
 *
 * A fresh array per read: oclif stores what it is handed on the flag definition,
 * and two commands must not share one mutable instance.
 */
export function databaseDriverFlagOptions(): string[] {
  return [...DATABASE_DRIVER_SELECTION_IDS];
}

/**
 * Declare `--database-driver` on a command.
 *
 * `options:` is an ENFORCED allowlist — oclif rejects anything outside it at
 * parse time, before the command body runs — so it must offer every driver kind
 * a boot host can actually select, or the flag refuses a driver the equivalent
 * `OS_DATABASE_DRIVER` env var happily accepts (#6860: `mysql` and `sqlite-wasm`
 * were missing and unusable through the flag).
 *
 * `summary` is the one part a command still writes, because the two commands
 * genuinely say different things (`os start` mentions the ambiguous-URL case,
 * `os dev` does not). The enumerated list is appended from the same array
 * `options:` gets, so the prose and the allowlist cannot disagree — the drift
 * that a hand-written description list invites, and that no gate would have
 * caught.
 */
export function databaseDriverFlag(summary: string) {
  const options = databaseDriverFlagOptions();
  const description = `${summary}: ${options.join(' | ')} (overrides $OS_DATABASE_DRIVER)`;
  // oclif asks `options.includes(input)` and only then calls `parse`, so a
  // spelling `parse` refuses better has to get past that one question. The
  // array's contents, which `--help` prints, hold the offered kinds alone.
  Object.defineProperty(options, 'includes', {
    value: (input: string) => databaseDriverFlagOptions().includes(input) || namesRetiredDriver(input),
  });
  return Flags.string({
    description,
    options,
    parse: async (input) => {
      if (namesRetiredDriver(input)) throw new Errors.CLIError(await retiredDriverRefusal(input), { exit: 2 });
      return input;
    },
  });
}
