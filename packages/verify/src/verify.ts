// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The verify runner — executes derived proofs against a live dogfood stack.
//
// This is what a consumer (a framework example OR a third-party app like hotcrm)
// would run: boot my app in-process, auto-derive a runtime contract from my
// metadata, exercise it through the real HTTP surface, and tell me where the
// declared behavior doesn't actually hold at runtime.


import type { VerifyStack } from './harness.js';
import { declaredCollection } from './artifact-collections.js';
import { closureReason, createClosureOf, isClosureAnswer } from './create-closure.js';
import { createdIdsFor, deriveCrudCases, fillRelationalRefs, requiredWhenNote, type CrudCase, type DerivedAssert } from './derive.js';
import { declaredRefusalNote, observeInsert } from './insert-hooks.js';
import { leftOutNote, sampleWriterFor } from './sample-writer.js';

export interface ObjectVerifyResult {
  object: string;
  status: 'verified' | 'fidelity-gaps' | 'create-failed' | 'read-failed' | 'skipped' | 'needs-fixture';
  checked?: number;
  /**
   * Why the object was not exercised, or, on a `verified` one, what of it was
   * not: a field its writer may not write, a value the app's own hook changed.
   */
  reason?: string;
  code?: number;
  detail?: string;
  mismatches?: Array<{ field: string; type: string; wrote: unknown; read: unknown }>;
}

export interface VerifyReport {
  app: string;
  results: ObjectVerifyResult[];
  summary: {
    objects: number;
    verified: number;
    fidelityGaps: number;
    createFailed: number;
    needsFixture: number;
    readFailed: number;
    skipped: number;
    mismatchTotal: number;
  };
}

function setEqual(a: unknown, b: unknown[]): boolean {
  if (!Array.isArray(a)) return false;
  return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}
function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
/** Whether `read` is `written`, compared as the assert says. An absent value and `null` are both an empty field. */
function holds(assert: DerivedAssert, written: unknown, read: unknown): boolean {
  if (assert.kind === 'set' && Array.isArray(written)) return setEqual(read, written);
  return deepEqual(read ?? null, written ?? null);
}

/**
 * Whether a refused create's body is the app's own validation answer, read from
 * the WHOLE body. The `/data` door answers a validation refusal with the flat
 * ADR-0112 envelope `{ error: <message>, code: 'VALIDATION_FAILED', fields, object }`
 * (`@objectstack/types` data-error-classification), the same top-level `code`
 * the sibling stages read off this door. The message comes first, so a long
 * app-authored message pushes `code` past any fixed-length cut of the text:
 * the verdict is never taken from the 280-character `detail` the row stores.
 * A body that is not JSON, or carries no string `code`, is read as text with
 * the stage's original pattern.
 */
function isValidationAnswer(text: string): boolean {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const code = (body as { code?: unknown } | null | undefined)?.code;
  if (typeof code === 'string') return code === 'VALIDATION_FAILED';
  return /VALIDATION_FAILED|Validation failed/i.test(text);
}

/**
 * Whether the engine refused a quantity the derived record made up because its
 * unit code is blank (`ERR_UNIT_CODE_REQUIRED`, ADR-0158 U5). The deriver
 * writes a code into every unit field it may write, so this is the field it may
 * not: a `readonly` (or `system`) unit code field, which the app fills by a
 * hook or a later step this record gave nothing to work from. That is a gap in
 * the fixture, not a failure of the app.
 *
 * ⛔ This one code only. `ERR_UNIT_CODE_UNKNOWN`, `ERR_UNIT_CODE_RETIRED` and
 * `ERR_UNIT_DIMENSION_MISMATCH` judge a code that IS there, and the deriver
 * offers only standard codes of the declared dimension: whatever code they
 * refuse, the app put there (a hook, a default), so they stay `create-failed`.
 */
function isBlankUnitAnswer(text: string): boolean {
  try {
    return (JSON.parse(text) as { code?: unknown } | null)?.code === 'ERR_UNIT_CODE_REQUIRED';
  } catch {
    return false;
  }
}

/**
 * Run auto-derived CRUD round-trip proofs for every object in `config`, as the
 * authenticated `token`, against the live `stack`. Returns a structured report;
 * never throws on a per-object failure (collects them).
 */
export async function runCrudVerification(
  stack: VerifyStack,
  token: string,
  config: any,
): Promise<VerifyReport> {
  const cases = deriveCrudCases(config);
  const results: ObjectVerifyResult[] = [];
  // Registry of created record ids, threaded so a dependent object's required
  // relation is filled with a real target id (topological order guarantees the
  // target was created first). One instance per object — reused across refs.
  // It starts with the user the token signs in as, for a reference to a user.
  const createdIds = await createdIdsFor(stack, token);
  const objectDefs = new Map<string, any>();
  for (const o of declaredCollection(config, 'objects')) if (o?.name) objectDefs.set(o.name, o);
  const asWriter = await sampleWriterFor(stack, token);

  for (const derived of cases as CrudCase[]) {
    if (derived.blocked) {
      results.push({ object: derived.object, status: 'skipped', reason: derived.blocked });
      continue;
    }
    const def = objectDefs.get(derived.object);
    const closure = createClosureOf(def);
    const { case: c, leftOut, blocked } = await asWriter(derived, def);
    const { body, missing } = fillRelationalRefs(c, createdIds);
    if (blocked || missing) {
      results.push({ object: c.object, status: 'skipped', reason: closure ? closureReason(closure) : blocked ?? missing });
      continue;
    }
    let created: Response;
    let left: Record<string, unknown> | undefined;
    try {
      ({ answer: created, left } = await observeInsert(stack, config, c.object, () => stack.apiAs(token, 'POST', `/data/${c.object}`, body)));
    } catch (e: any) {
      results.push({ object: c.object, status: 'create-failed', detail: String(e?.message ?? e).slice(0, 200) });
      continue;
    }
    if (created.status >= 300) {
      const text = await created.text();
      // The object declares that nobody creates it here, and the door answered
      // with that declaration. The create is sent all the same: any other
      // answer, an admitted one included, is a failure.
      if (closure && isClosureAnswer(closure, created.status, text)) {
        results.push({ object: c.object, status: 'skipped', reason: closureReason(closure), code: created.status });
        continue;
      }
      // A 400 validation failure means our auto-derived record didn't satisfy the
      // app's own validation rules (record-level format/json-schema/CEL) — that's
      // a fixture gap, not a platform finding. A 5xx (or crypto/driver error) is a
      // real runtime failure the app's author needs to see.
      // A refusal a hook of the app DECLARES is the app's own rule too.
      const declared = declaredRefusalNote(config, c.object, created.status, text);
      const isFixtureGap = declared !== undefined || (created.status === 400 && (isValidationAnswer(text) || isBlankUnitAnswer(text)));
      // A field the app requires only in one state is named with its condition:
      // the refusal itself says only that the field is required.
      const reason = isFixtureGap ? declared ?? requiredWhenNote(def, text) : undefined;
      results.push({
        object: c.object,
        status: isFixtureGap ? 'needs-fixture' : 'create-failed',
        ...(reason ? { reason } : {}),
        code: created.status,
        // The cut is for the stored row only; the verdict above read the whole answer.
        detail: text.slice(0, 280),
      });
      continue;
    }
    const cj = (await created.json()) as any;
    const id = cj?.id ?? cj?.record?.id;
    if (!id) {
      results.push({ object: c.object, status: 'create-failed', detail: 'no id returned' });
      continue;
    }
    createdIds.set(c.object, String(id));
    if (closure) {
      results.push({ object: c.object, status: 'create-failed', code: created.status, detail: `the create was admitted, although ${closureReason(closure)}` });
      continue;
    }

    const got = await stack.apiAs(token, 'GET', `/data/${c.object}/${id}`);
    if (got.status !== 200) {
      results.push({ object: c.object, status: 'read-failed', code: got.status });
      continue;
    }
    const rec = ((await got.json()) as any)?.record ?? {};

    const mismatches: ObjectVerifyResult['mismatches'] = [];
    const notes = leftOut.length > 0 ? [leftOutNote(leftOut, def)] : [];
    for (const a of c.asserts ?? []) {
      const actual = rec[a.field];
      if (holds(a, a.value, actual)) continue;
      // The app's own hook changed the value, and what it made of it is what
      // was stored: the store kept what it was given.
      if (left && !holds(a, a.value, left[a.field]) && holds(a, left[a.field], actual)) {
        notes.push(`field "${a.field}": the app's hook changed ${JSON.stringify(a.value)} to ${JSON.stringify(actual ?? null)} before it was stored`);
        continue;
      }
      mismatches.push({ field: a.field, type: a.type, wrote: a.value, read: actual });
    }
    results.push({
      object: c.object,
      status: mismatches.length ? 'fidelity-gaps' : 'verified',
      checked: (c.asserts ?? []).length,
      ...(notes.length ? { reason: notes.join('; ') } : {}),
      ...(mismatches.length ? { mismatches } : {}),
    });
  }

  const summary = {
    objects: results.length,
    verified: results.filter((r) => r.status === 'verified').length,
    fidelityGaps: results.filter((r) => r.status === 'fidelity-gaps').length,
    createFailed: results.filter((r) => r.status === 'create-failed').length,
    needsFixture: results.filter((r) => r.status === 'needs-fixture').length,
    readFailed: results.filter((r) => r.status === 'read-failed').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    mismatchTotal: results.reduce((n, r) => n + (r.mismatches?.length ?? 0), 0),
  };
  return { app: config?.manifest?.id ?? config?.manifest?.namespace ?? 'app', results, summary };
}

/** Pretty one-line-per-object summary for logs. */
export function formatReport(report: VerifyReport): string {
  const lines: string[] = [`\n=== objectstack verify — ${report.app} ===`];
  for (const r of report.results) {
    if (r.status === 'verified') lines.push(`  ✓ ${r.object}  (${r.checked} fields)${r.reason ? ` ${r.reason}` : ''}`);
    else if (r.status === 'fidelity-gaps') {
      lines.push(`  ⚠ ${r.object}  ${r.mismatches!.length} fidelity gap(s):`);
      for (const m of r.mismatches!) lines.push(`      ${m.field} <${m.type}>: wrote ${JSON.stringify(m.wrote)} → read ${JSON.stringify(m.read)}`);
    }
    else if (r.status === 'skipped') lines.push(`  – ${r.object}  skipped: ${r.reason}`);
    else if (r.status === 'needs-fixture') lines.push(`  ~ ${r.object}  needs-fixture (not exercised: the app's own rules refused the sample record verify wrote): ${r.reason ?? (r.detail ?? '').slice(0,120)}`);
    else lines.push(`  ✗ ${r.object}  ${r.status}${r.code ? ` (${r.code})` : ''}: ${r.detail ?? ''}`);
  }
  const s = report.summary;
  lines.push(`  ── ${s.verified} verified, ${s.fidelityGaps} gaps, ${s.createFailed + s.readFailed} FAILED, ${s.needsFixture} needs-fixture, ${s.skipped} skipped (${s.mismatchTotal} mismatches)`);
  if (s.needsFixture + s.skipped > 0) {
    lines.push('  verify takes no record of yours: to exercise an object it could not, write its record in a test of your own through bootStack (@objectstack/verify)');
  }
  return lines.join('\n');
}
