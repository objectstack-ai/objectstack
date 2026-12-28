// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A check judges the row that is written. At the real HTTP data door of the
// showcase, on an ordinary object, an import answers a column the object does
// not declare exactly as a plain create does — the column is named in that
// row's result, never dropped in silence — synchronously and through the async
// import job. An honest row still lands.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const CONTACT = 'showcase_contact';

interface Answer { status: number; body: any }
const rowResult = (a: Answer): any => a.body?.results?.[0];
const named = (r: any): { code: unknown; field: unknown } => ({ code: r?.code, field: r?.field });

// A row carrying one column the object does not declare, built so that column
// is one of the row's own columns.
const withUndeclared = (marker: string) =>
  JSON.parse(`{"name":"Row ${marker}","email":"${marker}@verify.test","__proto__":{"company":"x"}}`);

describe('an import is judged on the row it writes: an undeclared column answers as a plain create does', () => {
  let stack: VerifyStack;
  let token = '';

  const call = async (method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(token, method, path, body as any);
    let parsed: any; try { parsed = await res.json(); } catch { parsed = undefined; }
    return { status: res.status, body: parsed };
  };
  const countFor = async (marker: string): Promise<number> => {
    const filter = encodeURIComponent(JSON.stringify([['email', 'contains', marker]]));
    const res = await call('GET', `/data/${CONTACT}?$filter=${filter}&$top=50`);
    const rows = res.body?.records ?? res.body?.data ?? res.body?.value ?? res.body;
    return Array.isArray(rows) ? rows.length : 0;
  };
  const PENDING = ['pending', 'running', 'queued'];
  // Run an async import job and wait for its TERMINAL state (never stop mid-run),
  // returning the acceptance, the final progress, and the results.
  const runJob = async (rows: unknown[]): Promise<{ created: Answer; prog: Answer; results: Answer }> => {
    const created = await call('POST', `/data/${CONTACT}/import/jobs`, { format: 'json', rows });
    if (![200, 201].includes(created.status)) return { created, prog: created, results: created };
    const jobId = created.body.jobId;
    let prog: Answer = created; let tries = 0;
    do {
      await new Promise((r) => setTimeout(r, 200));
      prog = await call('GET', `/data/import/jobs/${jobId}`);
      tries++;
    } while (PENDING.includes(prog.body?.status) && tries < 120);
    const results = await call('GET', `/data/import/jobs/${jobId}/results`);
    return { created, prog, results };
  };

  beforeAll(async () => {
    stack = await bootShowcase();
    token = await stack.signIn();
  }, 300_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('the import names an undeclared column in the row result, exactly as a plain create names it, and nothing lands', async () => {
    const marker = 'icj-sync';
    const plain = await call('POST', `/data/${CONTACT}`, withUndeclared(marker));
    expect(plain.status, `plain create names the column: ${JSON.stringify(plain.body)}`).toBe(400);
    expect(named(plain.body)).toEqual({ code: 'INVALID_FIELD', field: '__proto__' });

    const imp = await call('POST', `/data/${CONTACT}/import`, { format: 'json', rows: [withUndeclared(marker)] });
    const row = rowResult(imp);
    expect(row?.ok, `import fails the row: ${JSON.stringify(imp.body)}`).toBe(false);
    expect(named(row), 'the import names the SAME column and code as a plain create').toEqual(named(plain.body));
    expect(String(row?.error), 'the row result names the column, not silence').toContain("Unknown field '__proto__'");
    expect(imp.body?.created, 'the import created nothing').toBe(0);
    expect(await countFor(marker), 'no row landed from the import').toBe(0);
  });

  it('the async import job reaches a terminal state, names the undeclared column in that row\'s result, and stores nothing', async () => {
    const marker = 'icj-job';
    const { created, prog, results } = await runJob([withUndeclared(marker)]);
    expect([200, 201], `the job was accepted: ${created.status} ${JSON.stringify(created.body)}`).toContain(created.status);
    expect(PENDING, `the job finished (not left pending): ${JSON.stringify(prog.body)}`).not.toContain(prog.body?.status);
    const row = rowResult(results);
    expect(row, `the job carries a row result: ${results.status} ${JSON.stringify(results.body)}`).toBeTruthy();
    expect(named(row), 'the job names the SAME column and code as a plain create').toEqual({ code: 'INVALID_FIELD', field: '__proto__' });
    expect(results.body?.created ?? 0, 'the job created nothing').toBe(0);
    expect(await countFor(marker), 'no row landed from the job').toBe(0);
  });

  it('control (sync): an honest row, every value a declared column, lands', async () => {
    const marker = 'icj-honest';
    const imp = await call('POST', `/data/${CONTACT}/import`, {
      format: 'json',
      rows: [{ name: `Row ${marker}`, email: `${marker}@verify.test`, company: 'Acme' }],
    });
    expect(imp.body?.created, `honest import lands: ${JSON.stringify(imp.body)}`).toBe(1);
    expect(await countFor(marker), 'the honest row is readable back').toBe(1);
  });

  it('control (async job): an honest row lands through the async import job too', async () => {
    const marker = 'icj-job-honest';
    const { prog, results } = await runJob([{ name: `Row ${marker}`, email: `${marker}@verify.test`, company: 'Acme' }]);
    expect(PENDING, `the job finished (not left pending): ${JSON.stringify(prog.body)}`).not.toContain(prog.body?.status);
    expect(results.body?.created ?? 0, `the honest job lands: ${JSON.stringify(results.body)}`).toBe(1);
    expect(await countFor(marker), 'the honest row is readable back').toBe(1);
  });

  const idOf = (a: Answer): unknown => a.body?.id ?? a.body?.record?.id ?? a.body?.data?.id;

  it('a clone with an undeclared override column answers as a plain create does', async () => {
    const marker = 'icj-clone';
    const src = await call('POST', `/data/${CONTACT}`, { name: `Row ${marker}`, email: `${marker}@verify.test`, company: 'Acme' });
    const srcId = idOf(src);
    expect(srcId, `the source record was created: ${src.status} ${JSON.stringify(src.body)}`).toBeTruthy();

    const plain = await call('POST', `/data/${CONTACT}`, withUndeclared(`${marker}-plain`));
    expect(named(plain.body), 'a plain create names the undeclared column').toEqual({ code: 'INVALID_FIELD', field: '__proto__' });

    const cloned = await call('POST', `/data/${CONTACT}/${srcId}/clone`, { overrides: JSON.parse('{"__proto__":{"company":"x"}}') });
    expect(cloned.status, `the clone names the column, not silence: ${cloned.status} ${JSON.stringify(cloned.body)}`).toBe(400);
    expect(named(cloned.body), 'the clone names the SAME column and code as a plain create').toEqual(named(plain.body));
    expect(await countFor(`${marker}-plain`), 'nothing landed from the refused plain create').toBe(0);
  });

  it('control: a clone with an honest override lands', async () => {
    const marker = 'icj-clone-honest';
    const src = await call('POST', `/data/${CONTACT}`, { name: `Row ${marker}`, email: `${marker}@verify.test`, company: 'Acme' });
    const srcId = idOf(src);
    expect(srcId, `the source record was created: ${src.status} ${JSON.stringify(src.body)}`).toBeTruthy();
    const cloned = await call('POST', `/data/${CONTACT}/${srcId}/clone`, { overrides: { email: `${marker}-copy@verify.test` } });
    expect([200, 201], `the honest clone lands: ${cloned.status} ${JSON.stringify(cloned.body)}`).toContain(cloned.status);
    expect(await countFor(`${marker}-copy`), 'the cloned row is readable back by its new email').toBe(1);
  });
});
