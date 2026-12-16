// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #4889 — PARENT-scoped `readonlyWhen` is a SERVER guarantee.
//
// `readonlyWhen: parent.status == 'paid'` on `showcase_invoice_line.{quantity,
// unit_price}` reads, in the showcase's own words, "once the header invoice is
// Paid, its lines are frozen". It was enforced only in the client grid: the
// server-side strip bound `record` and `previous` and nothing else, so every
// `parent.*` predicate faulted, took the fail-OPEN branch, and the write landed
// with a 200 while the UI still drew the cell locked. ADR-0124 D1 puts
// enforcement on the SERVER and makes the client courtesy; this suite pins that
// direction end-to-end through the real engine + a real driver, not through the
// strip function in isolation (PD #10: a `case` label is not enforcement —
// check the CALL SITE).
//
// The record-scoped contrast the issue drew — `showcase_invoice.tax_rate` with
// `readonlyWhen: record.status == 'paid'`, which worked all along — is pinned in
// the same file so a future change cannot fix one by breaking the other.
//
// #6457 extends this suite rather than starting its own, because what it changes
// is the same binding this file already owns: the header the engine resolves is
// now TOTAL over the MASTER object's declared fields, so a `parent.<field>`
// predicate no longer depends on which columns the driver echoed back. Only the
// MIDDLE row of the issue's verdict table moves (resolved-but-sparse: fail-OPEN
// ⇒ evaluated); the fail-CLOSED line above (unresolvable ⇒ LOCKED) is asserted
// unchanged, on the same fixtures, in the same block.

import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectQL } from './engine.js';

function makeDriver() {
  const stores = new Map<string, Map<string, any>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const checkOp = (value: any, cond: any): boolean => {
    if (cond === null || typeof cond !== 'object' || Array.isArray(cond) || cond instanceof Date) {
      return value === cond;
    }
    return Object.entries(cond).every(([op, target]: [string, any]) => {
      switch (op) {
        case '$eq': return value === target;
        case '$ne': return value !== target;
        case '$in': return Array.isArray(target) && target.includes(value);
        default: return true;
      }
    });
  };
  const matches = (row: any, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]: [string, any]) => {
      if (k === '$and') return (v as any[]).every((w) => matches(row, w));
      if (k === '$or') return (v as any[]).some((w) => matches(row, w));
      if (k === '$not') return !matches(row, v);
      return checkOp(row?.[k], v);
    });
  };
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      return Array.from(storeFor(object).values()).filter((r) => matches(r, ast?.where));
    },
    async findOne(object: string, ast: any) {
      for (const r of storeFor(object).values()) if (matches(r, ast?.where)) return r;
      return null;
    },
    async create(object: string, data: Record<string, unknown>) {
      n += 1;
      const id = (data.id as string) ?? `r_${n}`;
      const row = { ...data, id };
      storeFor(object).set(id, row);
      return row;
    },
    async update(object: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(object);
      const row = { ...s.get(id), ...data, id };
      s.set(id, row);
      return row;
    },
    async updateMany(object: string, ast: any, data: Record<string, unknown>) {
      const s = storeFor(object);
      let count = 0;
      for (const row of [...s.values()]) {
        if (!matches(row, ast?.where)) continue;
        s.set(row.id, { ...row, ...data, id: row.id });
        count += 1;
      }
      return count;
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count() { return 0; },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(object, r, undefined)));
    },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { __trx: true, commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor };
}

describe('parent-scoped readonlyWhen is enforced server-side (#4889)', () => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];

  beforeEach(async () => {
    engine = new ObjectQL();
    const d = makeDriver();
    storeFor = d.storeFor;
    engine.registerDriver(d.driver, true);
    await engine.init();
    // The showcase's shape, trimmed to what the lock needs
    // (`examples/app-showcase/src/data/objects/invoice.object.ts`).
    engine.registry.registerObject({
      name: 'showcase_invoice',
      fields: {
        invoice_number: { type: 'text' },
        status: { type: 'select', options: [{ value: 'draft' }, { value: 'sent' }, { value: 'paid' }] },
        // The RECORD-scoped contrast (invoice.object.ts L144).
        tax_rate: { type: 'number', readonlyWhen: "record.status == 'paid'" },
      },
    } as any);
    engine.registry.registerObject({
      name: 'showcase_invoice_line',
      fields: {
        invoice: { type: 'master_detail', reference: 'showcase_invoice', required: true },
        // PARENT-scoped (invoice.object.ts L201/L219/L225).
        product: { type: 'lookup', reference: 'showcase_product', readonlyWhen: "parent.status == 'paid'" },
        quantity: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
        unit_price: { type: 'currency', readonlyWhen: "parent.status == 'paid'" },
        // No lock at all — a line is still editable in the ways the author left open.
        description: { type: 'text' },
        // [#6457] The issue's own predicate — a lock that reads a header key the
        // driver may or may not have echoed back. TRUE on a header carrying no
        // `status`, which is what makes the middle-row flip observable.
        locked_until_status: { type: 'text', readonlyWhen: 'parent.status == null' },
        // [#6457] The recorded CONSEQUENCE (#4953's, one root over): a
        // materialised `null` is a PRESENT key, so `has()` over a DECLARED
        // master field is uniformly TRUE.
        has_guard: { type: 'text', readonlyWhen: 'has(parent.status)' },
        // [#6457] The #4649 line, unmoved: materialisation covers the master's
        // DECLARED fields only, so an author typo on the header stays
        // unevaluable — and therefore REFUSED since ADR-0137 D2 (fail-OPEN
        // before it) — instead of reading as null.
        typo_guard: { type: 'text', readonlyWhen: 'parent.stauts == null' },
      },
    } as any);

    storeFor('showcase_invoice').set('INV-1003', { id: 'INV-1003', invoice_number: 'INV-1003', status: 'paid', tax_rate: 8 });
    storeFor('showcase_invoice').set('INV-1004', { id: 'INV-1004', invoice_number: 'INV-1004', status: 'draft', tax_rate: 8 });
    // [#6457] A header row the driver returned WITHOUT its `status` column — the
    // MIDDLE row of the issue's verdict table. `status` is declared on the
    // master; this row simply does not carry the key.
    storeFor('showcase_invoice').set('INV-SPARSE', { id: 'INV-SPARSE', invoice_number: 'INV-SPARSE' });
    storeFor('showcase_invoice_line').set('line_paid', { id: 'line_paid', invoice: 'INV-1003', quantity: 6, unit_price: 49.99, description: 'seat' });
    storeFor('showcase_invoice_line').set('line_draft', { id: 'line_draft', invoice: 'INV-1004', quantity: 3, unit_price: 10, description: 'seat' });
    storeFor('showcase_invoice_line').set('line_sparse', {
      id: 'line_sparse', invoice: 'INV-SPARSE', quantity: 1, unit_price: 5,
      // A description OUTSIDE the 'seat' match set the bulk tests above use.
      description: 'sparse', locked_until_status: 'kept', has_guard: 'kept', typo_guard: 'kept',
    });
  });

  const line = (id: string) => storeFor('showcase_invoice_line').get(id);
  const invoice = (id: string) => storeFor('showcase_invoice').get(id);

  /** Everything the engine warned during one write — the strip's own channel,
   *  which is how the fail-OPEN exit and the LOCKED exits are told apart. */
  async function warningsDuring(run: () => Promise<unknown>): Promise<string[]> {
    const warns: string[] = [];
    const base = (engine as any).logger;
    (engine as any).logger = new Proxy(base, {
      get: (t: any, k: string) => (k === 'warn' ? (m: string) => warns.push(String(m)) : t[k]),
    });
    try {
      await run();
    } finally {
      (engine as any).logger = base;
    }
    return warns;
  }

  it('THE REGRESSION: a paid invoice\'s frozen line survives the PATCH that used to rewrite it', async () => {
    // Verbatim from the issue: PATCH {"quantity":9999,"unit_price":0.01} on a
    // line of the PAID invoice INV-1003 returned 200 and PERSISTED.
    await engine.update('showcase_invoice_line', { id: 'line_paid', quantity: 9999, unit_price: 0.01 });
    expect(line('line_paid')).toMatchObject({ quantity: 6, unit_price: 49.99 });
  });

  it('reports the strip to the caller as reason `readonly_when` (#3407 observability)', async () => {
    const events: any[] = [];
    await engine.update(
      'showcase_invoice_line',
      { id: 'line_paid', quantity: 9999 },
      { onFieldsDropped: (e: any) => events.push(e) } as any,
    );
    expect(events).toEqual([
      { object: 'showcase_invoice_line', fields: ['quantity'], reason: 'readonly_when' },
    ]);
  });

  it('leaves an unlocked field on the SAME locked row writable', async () => {
    await engine.update('showcase_invoice_line', { id: 'line_paid', quantity: 9999, description: 'renamed' });
    expect(line('line_paid')).toMatchObject({ quantity: 6, description: 'renamed' });
  });

  it('does NOT lock a line whose header is still draft (no false positives)', async () => {
    await engine.update('showcase_invoice_line', { id: 'line_draft', quantity: 42, unit_price: 12.5 });
    expect(line('line_draft')).toMatchObject({ quantity: 42, unit_price: 12.5 });
  });

  it('judges a REPOINT against the master the write lands on, not the one it leaves', async () => {
    // Moving a draft line onto the PAID invoice: the incoming `invoice` value is
    // the master whose state decides the lock.
    await engine.update('showcase_invoice_line', { id: 'line_draft', invoice: 'INV-1003', quantity: 777 });
    expect(line('line_draft')).toMatchObject({ invoice: 'INV-1003', quantity: 3 });
  });

  it('holds the field LOCKED when the header cannot be resolved (fail-CLOSED)', async () => {
    storeFor('showcase_invoice_line').set('orphan', { id: 'orphan', invoice: 'GONE', quantity: 1 });
    await engine.update('showcase_invoice_line', { id: 'orphan', quantity: 9999 });
    // An unresolvable `parent` is NOT read as "unlocked" — the declared lock is
    // not waived just because the platform could not check it.
    expect(line('orphan')).toMatchObject({ quantity: 1 });
  });

  it('enforces the lock on the BULK path too, per matched row (#3042 shape)', async () => {
    // One paid line + one draft line in the match set. `readonlyWhen` locked in
    // ≥1 matched row ⇒ the field is dropped for the whole batch.
    await engine.update('showcase_invoice_line', { quantity: 9999 }, { where: { description: 'seat' }, multi: true } as any);
    expect(line('line_paid')).toMatchObject({ quantity: 6 });
    expect(line('line_draft')).toMatchObject({ quantity: 3 });
  });

  it('leaves a bulk edit that touches only draft-header lines alone', async () => {
    await engine.update('showcase_invoice_line', { quantity: 55 }, { where: { invoice: 'INV-1004' }, multi: true } as any);
    expect(line('line_draft')).toMatchObject({ quantity: 55 });
    expect(line('line_paid')).toMatchObject({ quantity: 6 });
  });

  it('CONTRAST: the record-scoped lock on the header still works (and still only when TRUE)', async () => {
    await engine.update('showcase_invoice', { id: 'INV-1003', tax_rate: 99 });
    expect(invoice('INV-1003')).toMatchObject({ tax_rate: 8 });

    await engine.update('showcase_invoice', { id: 'INV-1004', tax_rate: 99 });
    expect(invoice('INV-1004')).toMatchObject({ tax_rate: 99 });
  });

  it('reads the header ONCE per single-id write, and not at all without a parent-scoped lock', async () => {
    const reads: string[] = [];
    const original = (engine as any).findOne.bind(engine);
    (engine as any).findOne = async (name: string, q: any, o?: any) => {
      reads.push(name);
      return original(name, q, o);
    };
    await engine.update('showcase_invoice_line', { id: 'line_paid', quantity: 9999 });
    expect(reads.filter((r) => r === 'showcase_invoice')).toHaveLength(1);

    // A payload touching no parent-scoped field pays nothing.
    reads.length = 0;
    await engine.update('showcase_invoice_line', { id: 'line_paid', description: 'note' });
    expect(reads.filter((r) => r === 'showcase_invoice')).toHaveLength(0);
  });

  // ── #6457 — the resolved header is TOTAL over the MASTER's declared fields ──
  //
  // The issue's three-row verdict table, pinned end-to-end. Exactly one row
  // moves. The other two — including #4889's fail-CLOSED line — are asserted on
  // the same fixtures precisely so the move cannot quietly take them with it,
  // and they are told apart by FAULT CHANNEL, not by the write's outcome: rows 2
  // and 3 can both end in "the field was not written", and only the warning says
  // whether that was an evaluated verdict or a refusal to guess.

  it('ROW 1 (header carries the key): evaluates as it always did, verdict unchanged', async () => {
    // INV-1003 carries `status: 'paid'`, so `parent.status == null` is FALSE and
    // the field is writable. No fault ⇒ nothing on the refusal channel.
    const warns = await warningsDuring(() =>
      engine.update('showcase_invoice_line', { id: 'line_paid', locked_until_status: 'written' }));
    expect(line('line_paid')).toMatchObject({ locked_until_status: 'written' });
    expect(warns.some((w) => w.includes('readonlyWhen could not be evaluated'))).toBe(false);
  });

  it('ROW 2 — THE FIX: a header missing the key now LOCKS instead of failing open', async () => {
    // Before #6457 this was `No such key: status` on a BOUND `parent`, so
    // `unknownVariableOf` did not match, the ordinary fail-OPEN exit ran, and
    // the declared lock was let through. The header is now total over the
    // master's declared fields, so `status` reads `null`, the predicate is TRUE,
    // and the field is stripped.
    const warns = await warningsDuring(() =>
      engine.update('showcase_invoice_line', { id: 'line_sparse', locked_until_status: 'forged' }));
    expect(line('line_sparse')).toMatchObject({ locked_until_status: 'kept' });
    // The verdict came from an EVALUATION: the fault exit (a refusal since
    // ADR-0137 D2) is not on the channel at all…
    expect(warns.some((w) => w.includes('readonlyWhen could not be evaluated'))).toBe(false);
    expect(warns.some((w) => w.includes("Field 'locked_until_status' is read-only (readonlyWhen)"))).toBe(true);
    // …and it is NOT #4889's unbound-root exit either — `parent` IS bound here.
    // This is the assertion that keeps ROW 2 and ROW 3 distinguishable.
    expect(warns.some((w) => w.includes("reads 'parent'"))).toBe(false);
  });

  it('ROW 2: the strip is reported to the caller as `readonly_when` (#3407)', async () => {
    const events: any[] = [];
    await engine.update(
      'showcase_invoice_line',
      { id: 'line_sparse', locked_until_status: 'forged' },
      { onFieldsDropped: (e: any) => events.push(e) } as any,
    );
    expect(events).toEqual([
      { object: 'showcase_invoice_line', fields: ['locked_until_status'], reason: 'readonly_when' },
    ]);
  });

  it('ROW 3 (unresolvable header): still LOCKED, and still by the UNBOUND-ROOT exit (#4889)', async () => {
    // The fail-closed line, unmoved and byte-identical: materialisation is only
    // ever applied to a row that EXISTS, so a header that resolves to nothing
    // still leaves `parent` unbound and still faults as `Unknown variable`.
    storeFor('showcase_invoice_line').set('orphan', { id: 'orphan', invoice: 'GONE', locked_until_status: 'kept' });
    const warns = await warningsDuring(() =>
      engine.update('showcase_invoice_line', { id: 'orphan', locked_until_status: 'forged' }));
    expect(line('orphan')).toMatchObject({ locked_until_status: 'kept' });
    expect(warns.some((w) => w.includes("reads 'parent'") && w.includes('LOCKED'))).toBe(true);
  });

  it('a sparse header that answers FALSE allows the change — by a VERDICT, not by a fault', async () => {
    // `parent.status == 'paid'` over a header carrying no status now evaluates
    // to FALSE. The write lands either way; what changed is why, and the why is
    // what every other predicate on that header depends on.
    const warns = await warningsDuring(() =>
      engine.update('showcase_invoice_line', { id: 'line_sparse', quantity: 42 }));
    expect(line('line_sparse')).toMatchObject({ quantity: 42 });
    expect(warns.some((w) => w.includes('readonlyWhen could not be evaluated'))).toBe(false);
  });

  it('CONSEQUENCE: `has(parent.<declared>)` is uniformly TRUE — it locks even on a sparse header', async () => {
    // CEL's own rule, the same one #4953 recorded for `record`: a materialised
    // `null` is a PRESENT key. `has()` guards against an UNDECLARED key on the
    // header, not against an empty value — test emptiness with `!= null`.
    await engine.update('showcase_invoice_line', { id: 'line_sparse', has_guard: 'forged' });
    expect(line('line_sparse')).toMatchObject({ has_guard: 'kept' });
  });

  it('BOUNDARY: an UNDECLARED key on the header stays unevaluable — and is REFUSED (#4649 unmoved, ADR-0137 D2)', async () => {
    // `parent.stauts` is a typo, not a sparse column. Materialising it would
    // paper over the bug; it must stay reportable — and since ADR-0137 D2 the
    // report is a refused write naming the field and the rule, not a change
    // let through with a log line.
    let err: any;
    const warns = await warningsDuring(async () => {
      try {
        await engine.update('showcase_invoice_line', { id: 'line_sparse', typo_guard: 'written' });
      } catch (e) {
        err = e;
      }
    });
    expect(err?.name).toBe('ValidationError');
    expect(err?.code).toBe('VALIDATION_FAILED');
    expect(err.fields).toContainEqual(expect.objectContaining({
      field: 'typo_guard',
      code: 'rule_violation',
      constraint: expect.objectContaining({ rule: 'readonlyWhen', reason: 'unevaluable', missingKey: 'stauts' }),
    }));
    expect(line('line_sparse')).toMatchObject({ typo_guard: 'kept' });
    expect(warns.some((w) => w.includes("Field 'typo_guard' readonlyWhen could not be evaluated"))).toBe(true);
  });

  it('does NOT mutate the stored header row — the materialised copy stays local', async () => {
    // The in-memory driver hands back the stored object BY REFERENCE, which is
    // exactly how a materialisation leaks: the header would silently gain a
    // `status: null` column that every later reader (and after-hooks) sees.
    await engine.update('showcase_invoice_line', { id: 'line_sparse', locked_until_status: 'forged' });
    expect('status' in invoice('INV-SPARSE')).toBe(false);
    expect(invoice('INV-SPARSE')).toEqual({ id: 'INV-SPARSE', invoice_number: 'INV-SPARSE' });
  });

  it('BULK: the batch path materialises its headers too, per matched row', async () => {
    await engine.update(
      'showcase_invoice_line',
      { locked_until_status: 'forged' },
      { where: { description: 'sparse' }, multi: true } as any,
    );
    expect(line('line_sparse')).toMatchObject({ locked_until_status: 'kept' });
  });

  it('BULK: a batch under a header that DOES carry the key still writes', async () => {
    await engine.update(
      'showcase_invoice_line',
      { locked_until_status: 'written' },
      { where: { description: 'seat' }, multi: true } as any,
    );
    expect(line('line_paid')).toMatchObject({ locked_until_status: 'written' });
    expect(line('line_draft')).toMatchObject({ locked_until_status: 'written' });
  });

  it('BULK: an unresolvable header still LOCKS the batch (fail-CLOSED, bulk twin)', async () => {
    storeFor('showcase_invoice_line').set('orphan_b', {
      id: 'orphan_b', invoice: 'GONE', description: 'orphaned', locked_until_status: 'kept',
    });
    await engine.update(
      'showcase_invoice_line',
      { locked_until_status: 'forged' },
      { where: { description: 'orphaned' }, multi: true } as any,
    );
    expect(line('orphan_b')).toMatchObject({ locked_until_status: 'kept' });
  });

  it('costs no extra header read — materialisation is a registry lookup, not a query', async () => {
    const reads: string[] = [];
    const original = (engine as any).findOne.bind(engine);
    (engine as any).findOne = async (name: string, q: any, o?: any) => {
      reads.push(name);
      return original(name, q, o);
    };
    await engine.update('showcase_invoice_line', { id: 'line_sparse', locked_until_status: 'forged' });
    expect(reads.filter((r) => r === 'showcase_invoice')).toHaveLength(1);
  });
});

// ── #19853 — `parent` is the header the write STORES, not the one it NAMES ──
//
// Every block above resolves `parent` payload-FK-first (#4889: a repoint is
// judged against the master it lands on). That rule is only as good as the
// repoint's LANDING. Two strips can take the FK back out after `parent` was
// resolved from it — the static `readonly` strip (a non-system caller's
// forged FK) and the FK's own `readonlyWhen` lock — and then the row stays
// under the header it had while every other parent-scoped lock was judged
// against a header it never reached. Measured on `origin/main` 2bbb462335
// before the fix, the card's own write: `update(l1, { amount: 999, invoice:
// 'inv_b' })` against a line of the PAID `inv_a` committed `{ amount: 999,
// invoice: 'inv_a' }` — the frozen line rewritten, still under the paid
// invoice. The header these cases expect is always the one the stored row
// hangs off afterwards.
describe('parent-scoped readonlyWhen reads the header the write STORES (#19853)', () => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];

  beforeEach(async () => {
    engine = new ObjectQL();
    const d = makeDriver();
    storeFor = d.storeFor;
    engine.registerDriver(d.driver, true);
    await engine.init();
    engine.registry.registerObject({ name: 'inv', fields: { status: { type: 'text' } } } as any);
    // The card's shape: a line can never be moved to another invoice.
    engine.registry.registerObject({
      name: 'inv_line',
      fields: {
        invoice: { type: 'master_detail', reference: 'inv', readonly: true },
        amount: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
        note: { type: 'text' },
      },
    } as any);
    // The legitimate repoint: the same lock, the FK writable.
    engine.registry.registerObject({
      name: 'inv_line_free',
      fields: {
        invoice: { type: 'master_detail', reference: 'inv' },
        amount: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
      },
    } as any);
    // The FK's OWN lock, record-scoped: a submitted line stays where it is.
    engine.registry.registerObject({
      name: 'inv_line_moored',
      fields: {
        stage: { type: 'text' },
        invoice: { type: 'master_detail', reference: 'inv', readonlyWhen: "record.stage == 'submitted'" },
        amount: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
      },
    } as any);
    // The FK's OWN lock, parent-scoped: no line lands on a void invoice. Its
    // verdict is #4889's and stays so — judged against the header it NAMES.
    engine.registry.registerObject({
      name: 'inv_line_void_guard',
      fields: {
        invoice: { type: 'master_detail', reference: 'inv', readonlyWhen: "parent.status == 'void'" },
        amount: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
      },
    } as any);
    // `requiredWhen` shares the binding (#4977), so it moves with it.
    engine.registry.registerObject({
      name: 'inv_line_po',
      fields: {
        invoice: { type: 'master_detail', reference: 'inv', readonly: true },
        po_ref: { type: 'text', requiredWhen: "parent.status == 'paid'" },
        note: { type: 'text' },
      },
    } as any);

    storeFor('inv').set('inv_a', { id: 'inv_a', status: 'paid' });
    storeFor('inv').set('inv_b', { id: 'inv_b', status: 'open' });
    storeFor('inv').set('inv_v', { id: 'inv_v', status: 'void' });
    storeFor('inv_line').set('l1', { id: 'l1', invoice: 'inv_a', amount: 100, note: 'paid' });
    storeFor('inv_line').set('l2', { id: 'l2', invoice: 'inv_b', amount: 200, note: 'open' });
    storeFor('inv_line_free').set('f1', { id: 'f1', invoice: 'inv_a', amount: 100 });
    storeFor('inv_line_free').set('f2', { id: 'f2', invoice: 'inv_b', amount: 200 });
    storeFor('inv_line_moored').set('m1', { id: 'm1', stage: 'submitted', invoice: 'inv_a', amount: 100 });
    storeFor('inv_line_void_guard').set('v1', { id: 'v1', invoice: 'inv_a', amount: 100 });
    storeFor('inv_line_po').set('p1', { id: 'p1', invoice: 'inv_b', po_ref: null, note: 'n0' });
  });

  const row = (object: string, id: string) => storeFor(object).get(id);

  async function rejection(p: Promise<unknown>): Promise<any> {
    try {
      await p;
    } catch (err) {
      return err;
    }
    throw new Error('expected the write to be refused, but it resolved');
  }

  it('THE CARD: naming another invoice beside a read-only FK no longer unlocks the paid line', async () => {
    await engine.update('inv_line', { id: 'l1', amount: 999, invoice: 'inv_b' });
    expect(row('inv_line', 'l1')).toMatchObject({ invoice: 'inv_a', amount: 100 });
  });

  it('CONTROL: the same lock without the repoint, unchanged', async () => {
    await engine.update('inv_line', { id: 'l1', amount: 555 });
    expect(row('inv_line', 'l1')).toMatchObject({ invoice: 'inv_a', amount: 100 });
  });

  it('reports both strips, each under its own reason', async () => {
    const events: any[] = [];
    await engine.update(
      'inv_line',
      { id: 'l1', amount: 999, invoice: 'inv_b' },
      { onFieldsDropped: (e: any) => events.push(e) } as any,
    );
    expect(events).toEqual([
      { object: 'inv_line', fields: ['amount'], reason: 'readonly_when' },
      { object: 'inv_line', fields: ['invoice'], reason: 'readonly' },
    ]);
  });

  it('under strictReadonlyWrites the stripped repoint is refused naming BOTH fields, and nothing lands', async () => {
    const err = await rejection(engine.update(
      'inv_line',
      { id: 'l1', amount: 999, invoice: 'inv_b', note: 'edited' },
      { strictReadonlyWrites: true } as any,
    ));
    expect(err.code).toBe('ERR_READONLY_FIELD_REJECTED');
    expect(err.name).toBe('ReadonlyFieldRejectedError');
    expect(err.fields).toEqual(['amount', 'invoice']);
    expect(err.drops).toEqual([
      { object: 'inv_line', fields: ['amount'], reason: 'readonly_when' },
      { object: 'inv_line', fields: ['invoice'], reason: 'readonly' },
    ]);
    expect(row('inv_line', 'l1')).toMatchObject({ invoice: 'inv_a', amount: 100, note: 'paid' });
  });

  it('REVERSE: naming a PAID invoice beside a read-only FK no longer locks an open line', async () => {
    // The over-lock twin: the row stays under the OPEN `inv_b`, so its amount
    // is writable, whatever header the payload named.
    await engine.update('inv_line', { id: 'l2', amount: 999, invoice: 'inv_a' });
    expect(row('inv_line', 'l2')).toMatchObject({ invoice: 'inv_b', amount: 999 });
  });

  it('reads ONE header for the stripped repoint — the one the row keeps', async () => {
    const reads: unknown[] = [];
    const original = (engine as any).findOne.bind(engine);
    (engine as any).findOne = async (name: string, q: any, o?: any) => {
      if (name === 'inv') reads.push(q?.where?.id);
      return original(name, q, o);
    };
    await engine.update('inv_line', { id: 'l1', amount: 999, invoice: 'inv_b' });
    expect(reads).toEqual(['inv_a']);
  });

  // Corrected 2026-12-16 (ADR-0058 #4889 addendum, as amended): this pinned
  // the landing header alone. A `readonlyWhen` lock is no `isSystem`
  // exemption, so the system write is judged under the paid header it leaves
  // as well: the FK lands and the amount is dropped.
  it('isSystem: the static strip does not run, the FK lands, and the lock reads the header it leaves as well as the one it lands on', async () => {
    await engine.update(
      'inv_line',
      { id: 'l1', amount: 999, invoice: 'inv_b' },
      { context: { isSystem: true } } as any,
    );
    expect(row('inv_line', 'l1')).toMatchObject({ invoice: 'inv_b', amount: 100 });
  });

  // Corrected 2026-12-16, as the isSystem case above.
  it('preserveAudit: the static strip keeps the FK, so the lock reads the header it leaves as well as the one it lands on', async () => {
    await engine.update(
      'inv_line',
      { id: 'l1', amount: 999, invoice: 'inv_b' },
      { context: { preserveAudit: true } } as any,
    );
    expect(row('inv_line', 'l1')).toMatchObject({ invoice: 'inv_b', amount: 100 });
  });

  // Corrected 2026-12-16 (ADR-0058 #4889 addendum, as amended): this pinned
  // "both fields commit". The amount is locked under the paid header the row
  // leaves, so the repoint lands and the amount is dropped.
  it('REPOINT paid → open: the FK lands, and the amount locked under the paid header it leaves is dropped', async () => {
    await engine.update('inv_line_free', { id: 'f1', invoice: 'inv_b', amount: 999 });
    expect(row('inv_line_free', 'f1')).toMatchObject({ invoice: 'inv_b', amount: 100 });
  });

  it('LEGITIMATE REPOINT open → paid: judged against the paid header it lands on, the amount is locked', async () => {
    await engine.update('inv_line_free', { id: 'f2', invoice: 'inv_a', amount: 999 });
    expect(row('inv_line_free', 'f2')).toMatchObject({ invoice: 'inv_a', amount: 200 });
  });

  it('the FK\'s own record-scoped lock keeps the row home, and the amount is judged against that home', async () => {
    const events: any[] = [];
    await engine.update(
      'inv_line_moored',
      { id: 'm1', invoice: 'inv_b', amount: 999 },
      { onFieldsDropped: (e: any) => events.push(e) } as any,
    );
    expect(row('inv_line_moored', 'm1')).toMatchObject({ invoice: 'inv_a', amount: 100 });
    expect(events).toEqual([
      { object: 'inv_line_moored', fields: ['invoice', 'amount'], reason: 'readonly_when' },
    ]);
  });

  it('the FK\'s own parent-scoped lock is judged against the header it names; the rest against the one it keeps', async () => {
    // `inv_v` is void, so the FK's own lock refuses the landing (#4889's rule,
    // unchanged for the FK itself). The row stays under the PAID `inv_a`, and
    // that is the header the amount's lock reads.
    await engine.update('inv_line_void_guard', { id: 'v1', invoice: 'inv_v', amount: 999 });
    expect(row('inv_line_void_guard', 'v1')).toMatchObject({ invoice: 'inv_a', amount: 100 });
  });

  it('requiredWhen shares the binding (#4977): a requirement is judged against the header the row keeps', async () => {
    // `p1` stays under the OPEN `inv_b` (its FK is read-only), so the paid-only
    // requirement does not apply to it — the named `inv_a` never becomes its
    // header.
    await engine.update('inv_line_po', { id: 'p1', invoice: 'inv_a', note: 'n1' });
    expect(row('inv_line_po', 'p1')).toMatchObject({ invoice: 'inv_b', po_ref: null, note: 'n1' });
  });

  it('requiredWhen: naming an open invoice beside a read-only FK no longer lets a paid line drop its requirement', async () => {
    // The requirement's half of the card: `p2` stays under the PAID `inv_a`, so
    // clearing `po_ref` takes it from compliant to violating (ADR-0113).
    storeFor('inv_line_po').set('p2', { id: 'p2', invoice: 'inv_a', po_ref: 'PO-7', note: 'n0' });
    const err = await rejection(engine.update('inv_line_po', { id: 'p2', invoice: 'inv_b', po_ref: null }));
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.fields).toEqual([expect.objectContaining({ field: 'po_ref', code: 'required' })]);
    expect(row('inv_line_po', 'p2')).toMatchObject({ invoice: 'inv_a', po_ref: 'PO-7' });
  });

  it('BULK: a stripped repoint does not unlock the matched rows under a paid header', async () => {
    await engine.update(
      'inv_line',
      { amount: 999, invoice: 'inv_b' },
      { where: { note: 'paid' }, multi: true } as any,
    );
    expect(row('inv_line', 'l1')).toMatchObject({ invoice: 'inv_a', amount: 100 });
  });

  it('BULK REVERSE: naming a paid header beside a read-only FK does not lock rows under an open one', async () => {
    await engine.update(
      'inv_line',
      { amount: 999, invoice: 'inv_a' },
      { where: { note: 'open' }, multi: true } as any,
    );
    expect(row('inv_line', 'l2')).toMatchObject({ invoice: 'inv_b', amount: 999 });
  });
});

// ADR-0058, #4889 addendum, as amended 2026-12-16: a `parent`-scoped
// `readonlyWhen` on a detail field is judged under the header the row LEAVES
// and the header it LANDS on, and holds when it is TRUE under either, on the
// by-id and bulk writes. The FK's own `parent`-scoped lock is judged the same
// way. A stored FK the caller is not served binds no header, which holds the
// lock. `requiredWhen` keeps its own binding. Freezing a whole document stays
// the job of `closedStates` (ADR-0162).
describe('a parent-scoped readonlyWhen locks under the header a row leaves as well as the one it lands on', () => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];

  beforeEach(async () => {
    engine = new ObjectQL();
    const d = makeDriver();
    storeFor = d.storeFor;
    engine.registerDriver(d.driver, true);
    await engine.init();
    engine.registry.registerObject({ name: 'lv_hd', fields: { status: { type: 'text' } } } as any);
    // A writable FK, a locked field and an unlocked one.
    engine.registry.registerObject({
      name: 'lv_line',
      fields: {
        hd: { type: 'master_detail', reference: 'lv_hd' },
        qty: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
        note: { type: 'text' },
        tag: { type: 'text' },
      },
    } as any);
    // The FK carries the same lock: a line neither leaves nor joins a paid header.
    engine.registry.registerObject({
      name: 'lv_line_fk',
      fields: {
        hd: { type: 'master_detail', reference: 'lv_hd', readonlyWhen: "parent.status == 'paid'" },
        // Locked only under a header in review: tells which header the rest
        // of a write is judged under when the FK stays home.
        amt: { type: 'number', readonlyWhen: "parent.status == 'review'" },
        note: { type: 'text' },
        tag: { type: 'text' },
      },
    } as any);
    // `requiredWhen` reads the same root and keeps its own binding.
    engine.registry.registerObject({
      name: 'lv_line_req',
      fields: {
        hd: { type: 'master_detail', reference: 'lv_hd' },
        po_ref: { type: 'text', requiredWhen: "parent.status == 'paid'" },
        tag: { type: 'text' },
      },
    } as any);

    storeFor('lv_hd').set('h_paid', { id: 'h_paid', status: 'paid' });
    storeFor('lv_hd').set('h_open', { id: 'h_open', status: 'open' });
    storeFor('lv_hd').set('h_open2', { id: 'h_open2', status: 'open' });
    storeFor('lv_hd').set('h_review', { id: 'h_review', status: 'review' });
    for (const id of ['p1', 'p2']) storeFor('lv_line').set(id, { id, hd: 'h_paid', qty: 1, note: 'n', tag: 'paid' });
    for (const id of ['o1', 'o2']) storeFor('lv_line').set(id, { id, hd: 'h_open', qty: 1, note: 'n', tag: 'open' });
    for (const id of ['p1', 'p2']) storeFor('lv_line_fk').set(id, { id, hd: 'h_paid', note: 'n', tag: 'paid' });
    for (const id of ['o1', 'o2']) storeFor('lv_line_fk').set(id, { id, hd: 'h_open', note: 'n', tag: 'open' });
    storeFor('lv_line_req').set('r1', { id: 'r1', hd: 'h_paid', po_ref: 'PO-1', tag: 'paid' });
    // Rows that hang off no header: the FK stored as null, and the FK key absent.
    for (const id of ['z1', 'z2']) storeFor('lv_line').set(id, { id, hd: null, qty: 1, note: 'n', tag: 'null_fk' });
    for (const id of ['a1', 'a2']) storeFor('lv_line').set(id, { id, qty: 1, note: 'n', tag: 'absent_fk' });
  });

  const row = (object: string, id: string) => storeFor(object).get(id);
  const bulk = (tag: string, extra: Record<string, unknown> = {}) => ({ where: { tag }, multi: true, ...extra }) as any;

  async function rejection(p: Promise<unknown>): Promise<any> {
    try {
      await p;
    } catch (err) {
      return err;
    }
    throw new Error('expected the write to be refused, but it resolved');
  }

  /** The line's `hd` FK is not served to `userId` on reads (the result mask's `hide`). */
  function hideHeaderFkFrom(userId: string) {
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      await next();
      if (ctx.object !== 'lv_line' || ctx.context?.isSystem || ctx.context?.userId !== userId) return;
      if (!['find', 'findOne'].includes(ctx.operation)) return;
      const apply = (r: any) => { if (r && typeof r === 'object') delete r.hd; };
      if (Array.isArray(ctx.result)) ctx.result.forEach(apply);
      else apply(ctx.result);
    });
  }

  // ── The rule ──────────────────────────────────────────────────────────

  it('a repoint off a locked header lands, and the locked field it changes is dropped', async () => {
    const events: any[] = [];
    await engine.update('lv_line', { id: 'p1', hd: 'h_open', qty: 9 }, { onFieldsDropped: (e: any) => events.push(e) } as any);
    expect(row('lv_line', 'p1')).toMatchObject({ hd: 'h_open', qty: 1 });
    expect(events).toEqual([{ object: 'lv_line', fields: ['qty'], reason: 'readonly_when' }]);
  });

  it('BULK: a repoint off a locked header lands, and the locked field it changes is dropped', async () => {
    await engine.update('lv_line', { hd: 'h_open', qty: 9 }, bulk('paid'));
    for (const id of ['p1', 'p2']) expect(row('lv_line', id)).toMatchObject({ hd: 'h_open', qty: 1 });
  });

  it('under strictReadonlyWrites the same write is refused naming the locked field, and nothing lands', async () => {
    const err = await rejection(engine.update('lv_line', { id: 'p1', hd: 'h_open', qty: 9 }, { strictReadonlyWrites: true } as any));
    expect(err.code).toBe('ERR_READONLY_FIELD_REJECTED');
    expect(err.fields).toEqual(['qty']);
    expect(row('lv_line', 'p1')).toMatchObject({ hd: 'h_paid', qty: 1 });
  });

  it('BULK under strictReadonlyWrites: refused naming the locked field, and nothing lands', async () => {
    const err = await rejection(engine.update('lv_line', { hd: 'h_open', qty: 9 }, bulk('paid', { strictReadonlyWrites: true })));
    expect(err.code).toBe('ERR_READONLY_FIELD_REJECTED');
    expect(err.fields).toEqual(['qty']);
    for (const id of ['p1', 'p2']) expect(row('lv_line', id)).toMatchObject({ hd: 'h_paid', qty: 1 });
  });

  it('an FK with its own parent-scoped lock is dropped on a move off a locked header', async () => {
    await engine.update('lv_line_fk', { id: 'p1', hd: 'h_open', note: 'moved' });
    expect(row('lv_line_fk', 'p1')).toMatchObject({ hd: 'h_paid', note: 'moved' });
  });

  it('BULK: an FK with its own parent-scoped lock is dropped on a move off a locked header', async () => {
    await engine.update('lv_line_fk', { hd: 'h_open', note: 'moved' }, bulk('paid'));
    for (const id of ['p1', 'p2']) expect(row('lv_line_fk', id)).toMatchObject({ hd: 'h_paid', note: 'moved' });
  });

  it('an FK held by the header it leaves keeps the row home, and the rest is judged under that home', async () => {
    // The FK's verdict is settled before the rest (#19853): it stays under the
    // paid header, where `amt` is unlocked, so `amt` lands; the review header
    // it named never becomes its header.
    await engine.update('lv_line_fk', { id: 'p1', hd: 'h_review', amt: 9 });
    expect(row('lv_line_fk', 'p1')).toMatchObject({ hd: 'h_paid', amt: 9 });
  });

  it('BULK: an FK held by the header it leaves keeps every row home, and the rest is judged under that home', async () => {
    await engine.update('lv_line_fk', { hd: 'h_review', amt: 9 }, bulk('paid'));
    for (const id of ['p1', 'p2']) expect(row('lv_line_fk', id)).toMatchObject({ hd: 'h_paid', amt: 9 });
  });

  it('a repoint onto a locked header is locked, as before', async () => {
    await engine.update('lv_line', { id: 'o1', hd: 'h_paid', qty: 9 });
    expect(row('lv_line', 'o1')).toMatchObject({ hd: 'h_paid', qty: 1 });
    await engine.update('lv_line_fk', { id: 'o1', hd: 'h_paid' });
    expect(row('lv_line_fk', 'o1')).toMatchObject({ hd: 'h_open' });
  });

  it('BULK: a repoint onto a locked header is locked, as before', async () => {
    await engine.update('lv_line', { hd: 'h_paid', qty: 9 }, bulk('open'));
    for (const id of ['o1', 'o2']) expect(row('lv_line', id)).toMatchObject({ hd: 'h_paid', qty: 1 });
    await engine.update('lv_line_fk', { hd: 'h_paid' }, bulk('open'));
    for (const id of ['o1', 'o2']) expect(row('lv_line_fk', id)).toMatchObject({ hd: 'h_open' });
  });

  it('isSystem is no exemption: a system repoint off a locked header drops the locked field', async () => {
    await engine.update('lv_line', { id: 'p1', hd: 'h_open', qty: 9 }, { context: { isSystem: true } } as any);
    expect(row('lv_line', 'p1')).toMatchObject({ hd: 'h_open', qty: 1 });
  });

  it('a stored FK the caller is not served binds no left header, which holds the lock', async () => {
    hideHeaderFkFrom('frank');
    await engine.update('lv_line', { id: 'o1', hd: 'h_open2', qty: 9 }, { context: { userId: 'frank' } } as any);
    expect(row('lv_line', 'o1')).toMatchObject({ hd: 'h_open2', qty: 1 });
  });

  it('BULK: a stored FK the caller is not served binds no left header, which holds the lock', async () => {
    hideHeaderFkFrom('frank');
    await engine.update('lv_line', { hd: 'h_open2', qty: 9 }, bulk('open', { context: { userId: 'frank' } }));
    for (const id of ['o1', 'o2']) expect(row('lv_line', id)).toMatchObject({ hd: 'h_open2', qty: 1 });
  });

  // ── Controls ──────────────────────────────────────────────────────────

  it('CONTROL: a repoint between two unlocked headers lands both fields', async () => {
    await engine.update('lv_line', { id: 'o1', hd: 'h_open2', qty: 9 });
    expect(row('lv_line', 'o1')).toMatchObject({ hd: 'h_open2', qty: 9 });
  });

  it('CONTROL BULK: a repoint between two unlocked headers lands both fields', async () => {
    await engine.update('lv_line', { hd: 'h_open2', qty: 9 }, bulk('open'));
    for (const id of ['o1', 'o2']) expect(row('lv_line', id)).toMatchObject({ hd: 'h_open2', qty: 9 });
  });

  it('CONTROL: a repoint off a locked header that changes no locked field, with no FK lock, lands', async () => {
    await engine.update('lv_line', { id: 'p1', hd: 'h_open', note: 'moved' });
    expect(row('lv_line', 'p1')).toMatchObject({ hd: 'h_open', qty: 1, note: 'moved' });
  });

  it('CONTROL BULK: a repoint off a locked header that changes no locked field, with no FK lock, lands', async () => {
    await engine.update('lv_line', { hd: 'h_open', note: 'moved' }, bulk('paid'));
    for (const id of ['p1', 'p2']) expect(row('lv_line', id)).toMatchObject({ hd: 'h_open', qty: 1, note: 'moved' });
  });

  it('CONTROL: a caller served the stored FK repoints between unlocked headers as before', async () => {
    hideHeaderFkFrom('frank');
    await engine.update('lv_line', { id: 'o1', hd: 'h_open2', qty: 9 }, { context: { userId: 'alice' } } as any);
    expect(row('lv_line', 'o1')).toMatchObject({ hd: 'h_open2', qty: 9 });
  });

  it('CONTROL: a row that hangs off no header (FK stored null) attaches to an unlocked header with its field', async () => {
    await engine.update('lv_line', { id: 'z1', hd: 'h_open', qty: 9 });
    expect(row('lv_line', 'z1')).toMatchObject({ hd: 'h_open', qty: 9 });
    await engine.update('lv_line', { id: 'z2', hd: 'h_open', qty: 9 }, { context: { userId: 'alice' } } as any);
    expect(row('lv_line', 'z2')).toMatchObject({ hd: 'h_open', qty: 9 });
  });

  it('CONTROL BULK: rows that hang off no header (FK stored null) attach to an unlocked header with their field', async () => {
    await engine.update('lv_line', { hd: 'h_open', qty: 9 }, bulk('null_fk', { context: { userId: 'alice' } }));
    for (const id of ['z1', 'z2']) expect(row('lv_line', id)).toMatchObject({ hd: 'h_open', qty: 9 });
  });

  it('CONTROL: a row whose FK key is absent is judged as one stored null: it attaches with its field', async () => {
    await engine.update('lv_line', { id: 'a1', hd: 'h_open', qty: 9 });
    expect(row('lv_line', 'a1')).toMatchObject({ hd: 'h_open', qty: 9 });
    await engine.update('lv_line', { id: 'a2', hd: 'h_open', qty: 9 }, { context: { userId: 'alice' } } as any);
    expect(row('lv_line', 'a2')).toMatchObject({ hd: 'h_open', qty: 9 });
  });

  it('CONTROL BULK: rows whose FK key is absent are judged as stored null: they attach with their field', async () => {
    await engine.update('lv_line', { hd: 'h_open', qty: 9 }, bulk('absent_fk', { context: { userId: 'alice' } }));
    for (const id of ['a1', 'a2']) expect(row('lv_line', id)).toMatchObject({ hd: 'h_open', qty: 9 });
  });

  it('CONTROL: requiredWhen keeps its binding, judged on the header the row lands on', async () => {
    await engine.update('lv_line_req', { id: 'r1', hd: 'h_open', po_ref: null });
    expect(row('lv_line_req', 'r1')).toMatchObject({ hd: 'h_open', po_ref: null });
  });

  it('CONTROL BULK: requiredWhen keeps its binding, judged on the header the row lands on', async () => {
    await engine.update('lv_line_req', { hd: 'h_open', po_ref: null }, bulk('paid'));
    expect(row('lv_line_req', 'r1')).toMatchObject({ hd: 'h_open', po_ref: null });
  });
});
