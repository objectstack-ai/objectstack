// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AUDIT_PROOF_BUNDLE_FORMAT,
  AUDIT_PROOF_BUNDLE_PARTIAL_FORMAT,
  AUDIT_ROW_VERDICTS,
  AuditProofBundleError,
  amendmentRow,
  canonicalJson,
  canonicalValue,
  checkpointBodyFromRow,
  checkpointDigest,
  checkpointRow,
  checkpointSeedContext,
  columnSaltsOf,
  commitValue,
  decodeCheckpointSeed,
  signedBodyBytes,
  verifyAuditLedger,
  verifyAuditProofBundle,
  type AmendmentSignedBody,
  type AuditProofBundle,
  type AuditVerifyReport,
  type CheckpointSignedBody,
  type ExpiryAmendmentBody,
  type RedactionAmendmentBody,
} from './index.js';
import { bindingCrypto, memoryEngine, recordingLogger } from './seal-store.testkit.js';
import { AuditSealer } from './sealer.js';
import type { IAuditCheckpointSigner } from '@objectstack/spec/contracts';
import { signingKeyContext } from './seed.js';
import { LocalCheckpointSigner, readAuditSealSecret, trustedSigningKey, writeAuditSealSecret } from './signer.js';

/**
 * ADR-0154 D9 — the live check over an in-memory engine double: per-row
 * verdicts against each checkpoint's leaf hashes, the trusted keys only, the
 * links of each chain, the scope flags, and the D7 / D8 acceptance rules over
 * hand-built amendments (their writers come with P3 and P4).
 *
 * Every live run here also writes its proof bundle (`--out`), and
 * `verifyNow` holds that the bundle, re-judged offline (`--bundle`) under the
 * deployment's fingerprint, gives the same report: each scenario below is
 * also a pin of the offline check.
 */

const H = 60 * 60 * 1000;
const DAY0 = Date.UTC(2026, 10, 10);
const at = (h: number, m: number) => new Date(DAY0 + h * H + m * 60_000).toISOString();

const LEDGER = {
  name: 'ledger_probe',
  fields: { id: { type: 'text' }, created_at: { type: 'datetime' }, action: { type: 'text' }, tenant_id: { type: 'lookup' }, payload: { type: 'textarea' } },
  lifecycle: { class: 'audit', retention: { maxAge: '90d' }, archive: { after: '90d', to: 'archive' }, seal: { valueFields: ['payload'] } },
};
const AMENDMENTS = { name: 'sys_audit_amendment', fields: {} };

const row = (id: string, created: string, tenant: string | null = 'org_a') => ({ id, created_at: created, action: 'update', tenant_id: tenant, payload: `{"v":"${id}"}` });

/**
 * A ledger sealed at 12:30: window 08:00 holds r1, r2 (org_a) and r3 (the
 * deployment), window 10:00 holds r4 (org_a), window 11:00 holds r5 (org_b).
 */
async function sealedLedger(options: { objects?: unknown[] } = {}) {
  const store = memoryEngine((options.objects ?? [LEDGER, AMENDMENTS]) as never);
  const crypto = bindingCrypto();
  const signer = new LocalCheckpointSigner({ engine: store.engine, crypto });
  const clock = { now: DAY0 + 12 * H + 30 * 60_000 };
  const sealer = new AuditSealer({ engine: store.engine, crypto, signer: () => signer, logger: recordingLogger(), now: () => clock.now });
  const ledger = store.hot.table('ledger_probe');
  ledger.push(row('r1', at(8, 10)), row('r2', at(8, 20)), row('r3', at(8, 30), null), row('r4', at(10, 5)), row('r5', at(11, 10), 'org_b'));
  await sealer.runPass();
  const checkpoints = () => store.hot.table('sys_audit_checkpoint');
  const checkpoint = (chain: string, sequence: number) => checkpoints().find((r) => r.chain_key === chain && r.sequence === sequence)!;
  /** The live check, and its proof bundle re-judged offline: the same report ({@link offlineOf}), fault texts aside. */
  const verifyNow = async (extra: { orgs?: string[]; from?: Date; to?: Date } = {}) => {
    let bundle: AuditProofBundle | undefined;
    const report = await verifyAuditLedger({ engine: store.engine, crypto, now: () => clock.now, ...extra, onProofBundle: (b) => { bundle = b; } });
    const offline = await verifyAuditProofBundle(JSON.parse(JSON.stringify(bundle)), { trustedKeys: [keyId], now: () => clock.now });
    expect(comparable(offline)).toEqual(comparable(offlineOf(report)));
    return report;
  };
  /** The live check's proof bundle, as a file carries it. */
  const bundleNow = async (): Promise<AuditProofBundle> => {
    let bundle: AuditProofBundle | undefined;
    await verifyAuditLedger({ engine: store.engine, crypto, now: () => clock.now, onProofBundle: (b) => { bundle = b; } });
    return JSON.parse(JSON.stringify(bundle));
  };
  const keyId = (await signer.activeKeyId())!;
  /** A trusted amendment row, signed by the deployment's key. */
  const amend = async (body: Omit<RedactionAmendmentBody, 'signing_key_id'> | Omit<ExpiryAmendmentBody, 'signing_key_id'>, id = `am_${store.hot.table('sys_audit_amendment').length}`) => {
    const full = { ...body, signing_key_id: keyId } as AmendmentSignedBody;
    const { signature } = await signer.sign(signedBodyBytes(full));
    store.hot.table('sys_audit_amendment').push(amendmentRow(full, { id, signature }));
    return id;
  };
  /** The commitment of `value` for `column` of `rowId`, under the salt of the checkpoint holding it. */
  const commitmentOf = async (cp: Record<string, unknown>, rowId: string, value: string, column = 'payload') => {
    const body = checkpointBodyFromRow(cp);
    const handle = await readAuditSealSecret(store.engine, body.seed_handle);
    const seed = decodeCheckpointSeed(await crypto.decrypt(handle!, checkpointSeedContext(body.sealed_object, body.tenant_id, body.sequence)));
    return commitValue(columnSaltsOf(seed, 'ledger_probe')(rowId, column), canonicalValue(value, { type: 'text' }));
  };
  return { ...store, crypto, signer, sealer, clock, ledger, checkpoints, checkpoint, verifyNow, bundleNow, keyId, amend, commitmentOf };
}

/** What the offline check answers for a live `report`: the same, without the count of the rows no bundle carries. */
const offlineOf = (report: AuditVerifyReport): AuditVerifyReport => ({ ...report, uncovered: null, uncovered_incomplete: [] });
/** A report without its fault texts, which may name what only one of the two checks read. */
const comparable = (report: AuditVerifyReport) => ({
  ...report,
  faults: report.faults.map(({ message: _message, ...fault }) => fault),
});

/** Row `id` reads with the time `text`, while the store goes on ordering it where its row stands: a text column orders by its characters. */
function readAs(store: Awaited<ReturnType<typeof sealedLedger>>['hot'], id: string, text: string) {
  const find = store.find.bind(store);
  store.find = async (object, query) => (await find(object, query)).map((r) => (r.id === id ? { ...r, created_at: text } : r));
}

/** Each row that is not unmodified, as `id: verdict` (`late!` for an unsealed late row). */
const verdicts = (report: AuditVerifyReport) =>
  Object.fromEntries(report.rows.map((r) => [r.row, r.verdict === 'late' && !r.sealed ? 'late!' : r.verdict]));
const faultKinds = (report: AuditVerifyReport) => report.faults.map((f) => `${f.chain}#${f.sequence ?? '-'}:${f.kind}`).sort();

/** A signing key nobody vouches for: its row is planted, its private half is the forger's own. */
function plantKey(s: Awaited<ReturnType<typeof sealedLedger>>) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from((publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url');
  const fingerprint = createHash('sha256').update(raw).digest('hex');
  s.hot.table('sys_audit_signing_key').push({ id: 'planted', fingerprint, public_key: raw.toString('base64'), private_handle: 'no-such-secret', status: 'active', created_at: at(0, 0), retired_at: null });
  return { fingerprint, sign: (bytes: Uint8Array) => sign(null, bytes, privateKey).toString('base64') };
}

describe('the verdicts are closed (D9)', () => {
  it('names exactly the six verdicts', () => {
    expect([...AUDIT_ROW_VERDICTS]).toEqual(['unmodified', 'modified', 'missing', 'late', 'redacted', 'expired']);
  });
});

describe('an untouched ledger verifies (D9 exit 0)', () => {
  it('reads every row unmodified, under the one key the deployment vouches for, with counts per chain', async () => {
    const s = await sealedLedger();
    const report = await s.verifyNow();
    expect(report.ok).toBe(true);
    expect(report.sealed).toBe(true);
    expect(report.faults).toEqual([]);
    expect(report.rows).toEqual([]);
    expect(report.keys).toEqual({ trusted: [s.keyId], untrusted: [] });
    expect(report.totals.unmodified).toBe(5);
    expect(report.chains.map((c) => [c.chain, c.checkpoints, c.counts.unmodified])).toEqual([
      ['deployment', 1, 1],
      ['org:org_a', 2, 3],
      ['org:org_b', 1, 1],
    ]);
  });

  it('reports nothing sealed when no object declares seal and no checkpoint is stored', async () => {
    const store = memoryEngine([{ name: 'plain', fields: {} }] as never);
    const report = await verifyAuditLedger({ engine: store.engine, crypto: bindingCrypto() });
    expect(report).toMatchObject({ ok: true, sealed: false, objects: [], rows: [], faults: [] });
  });

  it('reads a row the archive now holds as unmodified: the move is not a change (D8)', async () => {
    const s = await sealedLedger();
    const at1 = s.ledger.findIndex((r) => r.id === 'r1');
    s.archive.table('ledger_probe').push(...s.ledger.splice(at1, 1));
    const report = await s.verifyNow();
    expect(report.ok).toBe(true);
    expect(report.totals.unmodified).toBe(5);
  });
});

describe('each row is judged against its own leaf hash (option A)', () => {
  it('reads an edited row modified and its untouched sibling in the same checkpoint unmodified', async () => {
    const s = await sealedLedger();
    s.ledger.find((r) => r.id === 'r1')!.payload = '{"v":"forged"}';
    const report = await s.verifyNow();
    expect(verdicts(report)).toEqual({ r1: 'modified' });
    expect(report.rows[0]).toMatchObject({ object: 'ledger_probe', chain: 'org:org_a', sequence: 0, sealed: true });
    expect(report.chains.find((c) => c.chain === 'org:org_a')!.counts).toMatchObject({ unmodified: 2, modified: 1 });
    expect(report.ok).toBe(false);
  });

  it('reads a deleted row missing and its sibling unmodified', async () => {
    const s = await sealedLedger();
    s.ledger.splice(s.ledger.findIndex((r) => r.id === 'r2'), 1);
    const report = await s.verifyNow();
    expect(verdicts(report)).toEqual({ r2: 'missing' });
    expect(report.totals).toMatchObject({ unmodified: 4, missing: 1 });
    expect(report.ok).toBe(false);
  });

  it('reads a row whose created_at moved to another sealed window modified, once', async () => {
    const s = await sealedLedger();
    s.ledger.find((r) => r.id === 'r1')!.created_at = at(9, 15);
    const report = await s.verifyNow();
    expect(verdicts(report)).toEqual({ r1: 'modified' });
  });
});

describe('late rows (D3, D9)', () => {
  it('reads a row a late checkpoint holds as late and sealed: the run passes', async () => {
    const s = await sealedLedger();
    s.ledger.push(row('tardy', at(8, 50)));
    s.clock.now += H;
    await s.sealer.runPass();
    const report = await s.verifyNow();
    expect(verdicts(report)).toEqual({ tardy: 'late' });
    expect(report.rows[0].sealed).toBe(true);
    expect(report.ok).toBe(true);
  });

  it('reads a row of a sealed window no checkpoint lists as late and unsealed: the run fails', async () => {
    const s = await sealedLedger();
    s.ledger.push(row('backdated', at(9, 30)), row('in_sealed', at(10, 40), 'org_c'));
    const report = await s.verifyNow();
    expect(verdicts(report)).toEqual({ backdated: 'late!', in_sealed: 'late!' });
    expect(report.rows.every((r) => r.sequence === null)).toBe(true);
    expect(report.totals).toMatchObject({ late: 2, unsealed: 2 });
    expect(report.ok).toBe(false);
  });

  it('gives no verdict to a row after the last sealed window: it is not yet due', async () => {
    const s = await sealedLedger();
    s.ledger.push(row('fresh', at(12, 20)));
    const report = await s.verifyNow();
    expect(report.ok).toBe(true);
    expect(report.rows).toEqual([]);
  });
});

describe('rows sealing is behind on: counted per chain, with no verdict', () => {
  it('counts the rows no checkpoint covers with their oldest hour, and leaves ok as it is', async () => {
    const s = await sealedLedger();
    s.ledger.push(row('w1', at(12, 20)), row('w2', at(13, 10)), row('w3', at(14, 10), null));
    s.clock.now = DAY0 + 20 * H;
    const report = await s.verifyNow();
    expect(report.uncovered).toEqual([
      { object: 'ledger_probe', chain: 'deployment', rows: 1, oldest_window: at(14, 0) },
      { object: 'ledger_probe', chain: 'org:org_a', rows: 2, oldest_window: at(12, 0) },
    ]);
    expect(report.ok).toBe(true);
    expect(report.rows).toEqual([]);
    expect((await s.verifyNow({ orgs: ['org_a'] })).uncovered!.map((u) => u.chain)).toEqual(['org:org_a']);
    expect((await s.verifyNow({ from: new Date(at(13, 0)) })).uncovered!.map((u) => [u.chain, u.rows])).toEqual([['deployment', 1], ['org:org_a', 1]]);
    expect((await s.verifyNow({ to: new Date(at(13, 0)) })).uncovered!.map((u) => [u.chain, u.rows])).toEqual([['org:org_a', 1]]);
  });

  it('does not count a row of the current hour, nor one whose pass is simply due', async () => {
    const s = await sealedLedger();
    s.ledger.push(row('due', at(12, 20)));
    for (const [h, m, rows] of [[12, 40, 0], [13, 30, 0], [14, 9, 0], [14, 10, 1]]) {
      s.clock.now = Date.parse(at(h, m));
      expect((await s.verifyNow()).uncovered!.reduce((n, u) => n + u.rows, 0), `at ${h}:${m}`).toBe(rows);
    }
  });

  it('counts the rows of a ledger nothing sealed yet, the archive\'s among them', async () => {
    const s = await sealedLedger();
    s.hot.table('sys_audit_checkpoint').splice(0);
    s.archive.table('ledger_probe').push(...s.ledger.splice(0, 1));
    const report = await s.verifyNow();
    expect(report.uncovered!.map((u) => [u.chain, u.rows])).toEqual([['deployment', 1], ['org:org_a', 3]]);
  });

  it('keeps the verdict when the count cannot finish, and says where it stopped and why', async () => {
    const s = await sealedLedger();
    s.ledger.push(row('w1', at(12, 20)), row('w2', at(14, 10)), row('w3', at(15, 10)));
    readAs(s.hot, 'w2', '2026-11-10T14:1x');
    s.clock.now = DAY0 + 20 * H;
    const report = await s.verifyNow();
    expect(report).toMatchObject({ ok: true, faults: [], rows: [], totals: { unmodified: 5 } });
    expect(report.uncovered).toEqual([{ object: 'ledger_probe', chain: 'org:org_a', rows: 1, oldest_window: at(12, 0) }]);
    expect(report.uncovered_incomplete).toEqual([{ object: 'ledger_probe', from: at(13, 0), message: expect.stringContaining('w2.created_at') }]);

    s.ledger.find((r) => r.id === 'r1')!.payload = '{"v":"changed"}';
    expect(verdicts(await s.verifyNow())).toEqual({ r1: 'modified' });
  });

  it.each([
    ['an earlier hour', '2026-11-10T09:10:00.000Z', []],
    ['a later hour', '2026-11-10T17:10:00.000Z', []],
    ['a later hour, after a row of its own', '2026-11-10T17:10:00.000Z', [row('w0', at(14, 5))]],
  ])('stops the count with a reason at a row the store orders in another hour than the one it names: %s', async (_hour, text, beside) => {
    const s = await sealedLedger();
    s.ledger.push(row('w1', at(12, 20)), ...beside, row('w2', at(14, 10)), row('w3', at(15, 10)));
    readAs(s.hot, 'w2', text);
    s.clock.now = DAY0 + 20 * H;
    const report = await s.verifyNow();
    expect(report).toMatchObject({ ok: true, faults: [], rows: [], totals: { unmodified: 5 } });
    expect(report.uncovered).toEqual([{ object: 'ledger_probe', chain: 'org:org_a', rows: 1, oldest_window: at(12, 0) }]);
    expect(report.uncovered_incomplete).toEqual([{ object: 'ledger_probe', from: at(13, 0), message: expect.stringContaining('w2.created_at') }]);
  });

  it('answers null offline: a proof bundle does not carry them', async () => {
    const s = await sealedLedger();
    const offline = await verifyAuditProofBundle(await s.bundleNow(), { trustedKeys: [s.keyId], now: () => s.clock.now });
    expect(offline.uncovered).toBeNull();
    expect(offline.uncovered_incomplete).toEqual([]);
  });
});

describe('every window up to the last sealed one is judged, once and in order', () => {
  describe.each([
    ['an earlier hour', '2026-11-10T06:10:00.000Z'],
    ['a later hour', '2026-11-10T11:30:00.000Z'],
    ['an hour not sealed yet', '2026-11-10T17:10:00.000Z'],
    ['no hour', '2026-11-10T09:1x'],
  ])('a row of a sealed window that names %s', (_hour, text) => {
    // No checkpoint names 09:00; one names 10:00.
    it.each([['a window no checkpoint names', 9], ['a window a checkpoint names', 10]])('reads late and unsealed where its store places it, alone and beside another: %s', async (_window, h) => {
      const s = await sealedLedger();
      s.ledger.push(row('x1', at(h, 2)));
      readAs(s.hot, 'x1', text);
      const alone = await s.verifyNow();
      expect(verdicts(alone)).toEqual({ x1: 'late!' });
      expect(alone).toMatchObject({ ok: false, faults: [], uncovered: [], uncovered_incomplete: [], totals: { unmodified: 5, late: 1, unsealed: 1 } });

      s.ledger.push(row('x2', at(h, 20)));
      const beside = await s.verifyNow();
      expect(verdicts(beside)).toEqual({ x1: 'late!', x2: 'late!' });
      expect(beside.totals.unmodified).toBe(5);
    });
  });

  it('leaves a row a trusted checkpoint outside the run\'s range lists to that checkpoint', async () => {
    const s = await sealedLedger();
    // Another spelling of the same instant, which its store orders before 08:00.
    s.ledger.find((r) => r.id === 'r4')!.created_at = at(5, 5);
    readAs(s.hot, 'r4', '2026-11-10 10:05:00');
    expect(verdicts(await s.verifyNow())).toEqual({});
    expect(await s.verifyNow({ to: new Date(at(9, 0)) })).toMatchObject({ ok: true, rows: [], totals: { unmodified: 3 } });

    // Listed before the run's range, and stored now in a sealed window of it and past the last one.
    s.ledger.find((r) => r.id === 'r1')!.created_at = at(9, 15);
    s.ledger.find((r) => r.id === 'r2')!.created_at = at(13, 10);
    s.clock.now = DAY0 + 20 * H;
    expect(verdicts(await s.verifyNow())).toEqual({ r1: 'modified', r2: 'modified' });
    expect(await s.verifyNow({ from: new Date(at(9, 0)) })).toMatchObject({ ok: true, rows: [], uncovered: [] });
  });

  describe('a checkpoint answers only for the row it is judged against', () => {
    const FROM_9 = { from: new Date(at(9, 0)) };
    /** Row `id` moved to the archive as it is; the hot store's copy goes. */
    const archive = (s: Awaited<ReturnType<typeof sealedLedger>>, id: string) => {
      const [moved] = s.ledger.splice(s.ledger.findIndex((r) => r.id === id), 1);
      s.archive.table('ledger_probe').push({ ...moved });
      return moved;
    };

    it('reads another row under a listed id late and unsealed, with a range and without one', async () => {
      const s = await sealedLedger();
      archive(s, 'r1');
      s.ledger.push({ ...row('r1', at(9, 15)), payload: '{"v":"other"}' });
      for (const range of [{}, FROM_9]) {
        const report = await s.verifyNow(range);
        expect(report.rows).toEqual([{ object: 'ledger_probe', chain: 'org:org_a', row: 'r1', verdict: 'late', sealed: false, sequence: null }]);
        expect(report.ok).toBe(false);
      }
      expect((await s.verifyNow()).totals).toMatchObject({ unmodified: 5, late: 1, unsealed: 1 });
      // The run that ends before the other row stands judges the listed one alone.
      expect(await s.verifyNow({ to: new Date(at(9, 0)) })).toMatchObject({ ok: true, totals: { unmodified: 3 } });
    });

    it.each([
      ['in the same window', at(8, 40)],
      ['before the first window a checkpoint names', at(5, 10)],
      ['in a later window a checkpoint names', at(10, 40)],
    ])('reads the archive\'s other row under a listed id late and unsealed: %s', async (_where, created) => {
      const s = await sealedLedger();
      s.archive.table('ledger_probe').push({ ...row('r1', created), payload: '{"v":"other"}' });
      const report = await s.verifyNow();
      expect(verdicts(report)).toEqual({ r1: 'late!' });
      expect(report).toMatchObject({ ok: false, totals: { unmodified: 5, unsealed: 1 } });
    });

    it('counts another row under a listed id past the last sealed window among the uncovered', async () => {
      const s = await sealedLedger();
      archive(s, 'r1');
      s.ledger.push({ ...row('r1', at(13, 10)), payload: '{"v":"other"}' });
      s.clock.now = DAY0 + 20 * H;
      for (const range of [{}, FROM_9]) {
        expect((await s.verifyNow(range)).uncovered).toEqual([{ object: 'ledger_probe', chain: 'org:org_a', rows: 1, oldest_window: at(13, 0) }]);
      }
    });

    it('finds nothing in a row both stores hold alike, whatever form each keeps its values in', async () => {
      const s = await sealedLedger();
      // Copied to the archive and not yet deleted from the hot store.
      for (const r of s.ledger) s.archive.table('ledger_probe').push({ ...r, created_at: new Date(r.created_at as string) });
      for (const range of [{}, FROM_9, { to: new Date(at(9, 0)) }]) expect(await s.verifyNow(range)).toMatchObject({ ok: true, rows: [] });
      expect((await s.verifyNow()).totals.unmodified).toBe(5);
    });

    it('leaves a row changed in place to the checkpoint that lists it, also when both stores hold the changed row', async () => {
      const s = await sealedLedger();
      s.ledger.find((r) => r.id === 'r1')!.created_at = at(9, 15);
      for (const copied of [false, true]) {
        if (copied) s.archive.table('ledger_probe').push({ ...s.ledger.find((r) => r.id === 'r1')! });
        expect(verdicts(await s.verifyNow())).toEqual({ r1: 'modified' });
        expect(await s.verifyNow(FROM_9)).toMatchObject({ ok: true, rows: [] });
      }
    });
  });

  it('leaves no row to a checkpoint outside the run\'s range that nothing vouches for', async () => {
    const s = await sealedLedger();
    s.ledger.find((r) => r.id === 'r4')!.created_at = at(5, 5);
    readAs(s.hot, 'r4', '2026-11-10 10:05:00');
    s.checkpoint('org:org_a', 1).signature = 'AAAA';
    const report = await s.verifyNow({ to: new Date(at(9, 0)) });
    expect(verdicts(report)).toEqual({ r4: 'late!' });
    expect(faultKinds(report)).toEqual(['org:org_a#1:signature']);
  });

  it.each([
    ['an earlier hour', '2026-11-10T03:10:00.000Z', false],
    ['a later hour', '2026-11-10T09:10:00.000Z', false],
    ['an hour not sealed yet', '2026-11-10T17:10:00.000Z', false],
    ['no hour', '2026-11-10T05:1x', false],
    ['a later hour, the other row in the archive', '2026-11-10T09:10:00.000Z', true],
    ['a later hour, both in the archive', '2026-11-10T09:10:00.000Z', 'both'],
  ])('reads each row before the first window a checkpoint names late and unsealed, whatever hour the first one names: %s', async (_hour, text, archived) => {
    const s = await sealedLedger();
    const first = archived === 'both' ? s.archive : s.hot;
    first.table('ledger_probe').push(row('x0', at(5, 10)));
    (archived ? s.archive : s.hot).table('ledger_probe').push(row('x1', at(6, 10), 'org_b'));
    readAs(first, 'x0', text);
    const report = await s.verifyNow();
    expect(verdicts(report)).toEqual({ x0: 'late!', x1: 'late!' });
    expect(report).toMatchObject({ ok: false, faults: [], uncovered: [], uncovered_incomplete: [], totals: { unmodified: 5, late: 2, unsealed: 2 } });
    // Offline, the whole report is the same but for the count a bundle does not carry.
    expect(await verifyAuditProofBundle(await s.bundleNow(), { trustedKeys: [s.keyId], now: () => s.clock.now })).toEqual({ ...report, uncovered: null });
  });

  it('reads the rows before the first window a checkpoint names within the run\'s scope', async () => {
    const s = await sealedLedger();
    s.ledger.push(row('x0', at(5, 10)), row('x1', at(6, 10), 'org_b'), row('x2', at(7, 10)));
    readAs(s.hot, 'x0', '2026-11-10T09:10:00.000Z');
    expect(verdicts(await s.verifyNow({ orgs: ['org_b'] }))).toEqual({ x1: 'late!' });
    expect(verdicts(await s.verifyNow({ from: new Date(at(6, 0)) }))).toEqual({ x1: 'late!', x2: 'late!' });
    expect(verdicts(await s.verifyNow({ to: new Date(at(7, 0)) }))).toEqual({ x0: 'late!', x1: 'late!' });
    expect(verdicts(await s.verifyNow({ from: new Date(at(8, 0)) }))).toEqual({});
  });

  it('reads the rows of the sealed windows where no checkpoint in scope names one', async () => {
    const s = await sealedLedger();
    s.ledger.push(row('tardy', at(8, 50)));
    s.clock.now += H;
    await s.sealer.runPass();
    // Only the late checkpoint of org_a is left: its sealed-through says which windows are sealed.
    const left = s.checkpoints().filter((c) => c.kind === 'late');
    s.checkpoints().splice(0, Number.POSITIVE_INFINITY, ...left);
    s.ledger.push(row('x0', at(5, 10), 'org_b'));
    readAs(s.hot, 'x0', '2026-11-10T09:10:00.000Z');
    // Not `verifyNow`: a bundle carries no checkpoint out of its scope, so the key of this one is not named offline.
    let bundle: AuditProofBundle | undefined;
    const report = await verifyAuditLedger({ engine: s.engine, crypto: s.crypto, now: () => s.clock.now, orgs: ['org_b'], onProofBundle: (b) => { bundle = b; } });
    expect(verdicts(report)).toEqual({ x0: 'late!' });
    expect(verdicts(await verifyAuditProofBundle(bundle, { trustedKeys: [s.keyId], now: () => s.clock.now }))).toEqual(verdicts(report));
  });

  it('reads every row before the first window a checkpoint names, page by page, and judges the rows sealed after them', async () => {
    const s = await sealedLedger();
    const ids = Array.from({ length: 1100 }, (_, i) => `x${String(i).padStart(4, '0')}`);
    s.ledger.push(...ids.map((id, i) => row(id, at(5, i % 60))));
    s.ledger.find((r) => r.id === 'r1')!.payload = '{"v":"changed"}';
    const report = await s.verifyNow();
    expect(report.totals).toMatchObject({ late: 1100, unsealed: 1100, modified: 1, unmodified: 4 });
  });

  it('says so where nothing is sealed and the first row of all is ordered in another hour: no row is counted', async () => {
    const s = await sealedLedger();
    s.hot.table('sys_audit_checkpoint').splice(0);
    s.ledger.push(row('x0', at(5, 10)));
    readAs(s.hot, 'x0', '2026-11-10T09:10:00.000Z');
    const report = await s.verifyNow();
    expect(report.uncovered).toEqual([]);
    expect(report.uncovered_incomplete).toEqual([{ object: 'ledger_probe', from: null, message: expect.stringContaining('x0.created_at') }]);
  });
});

describe('trust: only keys the anchor vouches for (D6)', () => {
  it('refuses a checkpoint re-signed under a planted key: a fault, the key untrusted, its rows late and unsealed', async () => {
    const s = await sealedLedger();
    const planted = plantKey(s);
    const cp = s.checkpoint('org:org_b', 0);
    s.ledger.find((r) => r.id === 'r5')!.payload = '{"v":"forged"}';
    const forged = { ...checkpointBodyFromRow(cp), signing_key_id: planted.fingerprint } as CheckpointSignedBody;
    Object.assign(cp, { signing_key_id: planted.fingerprint, signature: planted.sign(signedBodyBytes(forged)) });
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_b#0:untrusted_key']);
    expect(report.keys.untrusted).toEqual([planted.fingerprint]);
    expect(report.keys.trusted).toEqual([s.keyId]);
    expect(verdicts(report)).toEqual({ r5: 'late!' });
    expect(report.ok).toBe(false);
  });

  it('refuses a checkpoint whose signed fields were changed: the signature fails, and the next link with it', async () => {
    const s = await sealedLedger();
    s.checkpoint('org:org_a', 0).sealed_at = at(12, 0);
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_a#0:signature', 'org:org_a#1:link']);
    expect(verdicts(report)).toEqual({ r1: 'late!', r2: 'late!' });
  });

  it('refuses two checkpoints at one sequence of one chain: neither holds anything', async () => {
    const s = await sealedLedger();
    s.checkpoints().push({ ...s.checkpoint('org:org_b', 0), id: 'twin' });
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_b#0:duplicate']);
    expect(verdicts(report)).toEqual({ r5: 'late!' });
  });

  it('faults a row id two checkpoints list, though each is signed and linked: the second listing holds nothing (S7)', async () => {
    const s = await sealedLedger();
    // A second, validly signed and linked checkpoint of org_b re-listing r5, under its own sealed seed.
    const first = checkpointBodyFromRow(s.checkpoint('org:org_b', 0));
    const handle = await readAuditSealSecret(s.engine, first.seed_handle);
    const seed = await s.crypto.decrypt(handle!, checkpointSeedContext('ledger_probe', 'org_b', 0));
    const context = checkpointSeedContext('ledger_probe', 'org_b', 1);
    const resealed = await s.crypto.encrypt(seed, context);
    await writeAuditSealSecret(s.engine, resealed, context);
    const body: CheckpointSignedBody = { ...first, sequence: 1, previous_digest: checkpointDigest(first), seed_handle: resealed.id };
    const { signature } = await s.signer.sign(signedBodyBytes(body));
    s.checkpoints().push(checkpointRow(body, { id: 'again', signature, leafHashes: JSON.parse(String(s.checkpoint('org:org_b', 0).leaf_hashes)) }));
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_b#1:listed_twice']);
    expect(report.ok).toBe(false);
    expect(report.totals).toMatchObject({ unmodified: 5 });
  });

  it('reports a checkpoint row that is not a signed body as malformed: the run fails', async () => {
    const s = await sealedLedger();
    s.checkpoint('org:org_b', 0).row_ids = '["r5","r5"]';
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_b#-:malformed']);
    expect(report.ok).toBe(false);
  });

  it('refuses a stored chain key that disagrees with the signed organization', async () => {
    const s = await sealedLedger();
    s.checkpoint('org:org_b', 0).chain_key = 'org:org_z';
    expect(faultKinds(await s.verifyNow())).toEqual(['org:org_b#0:chain_key']);
  });
});

describe('a checkpoint holds its rows only through its signed root and its seed', () => {
  it('refuses leaf hashes that do not rebuild the signed root: the checkpoint holds nothing', async () => {
    const s = await sealedLedger();
    const cp = s.checkpoint('org:org_a', 0);
    const hashes = JSON.parse(String(cp.leaf_hashes)) as string[];
    cp.leaf_hashes = canonicalJson([hashes[1], hashes[0]]);
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_a#0:leaf_hashes']);
    expect(report.faults[0].message).toMatch(/do not rebuild the signed root/);
    expect(verdicts(report)).toEqual({ r1: 'late!', r2: 'late!' });
  });

  it('refuses leaf hashes of another length than the row ids and the leaf count', async () => {
    const s = await sealedLedger();
    const cp = s.checkpoint('org:org_a', 0);
    cp.leaf_hashes = canonicalJson((JSON.parse(String(cp.leaf_hashes)) as string[]).slice(0, 1));
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_a#0:leaf_hashes']);
    expect(report.faults[0].message).toMatch(/1 hash\(es\) for 2 row id\(s\) and a leaf count of 2/);
  });

  it('refuses a checkpoint whose seed is gone', async () => {
    const s = await sealedLedger();
    const handle = checkpointBodyFromRow(s.checkpoint('org:org_b', 0)).seed_handle;
    const secrets = s.hot.table('sys_secret');
    secrets.splice(secrets.findIndex((r) => r.id === handle), 1);
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_b#0:seed']);
    expect(verdicts(report)).toEqual({ r5: 'late!' });
  });
});

describe('links: the whole chain, whatever the window range (D4)', () => {
  it('reports a removed checkpoint as a gap, and its rows as unsealed', async () => {
    const s = await sealedLedger();
    s.ledger.push(row('r6', at(11, 30)));
    s.clock.now += H;
    await s.sealer.runPass(); // org_a sequence 2: window 11:00, resumed for the chain it did not hold
    const cps = s.checkpoints();
    cps.splice(cps.indexOf(s.checkpoint('org:org_a', 1)), 1);
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_a#1:gap']);
    expect(verdicts(report)).toEqual({ r4: 'late!' });
  });

  it('checks links outside --from/--to, and judges rows only inside', async () => {
    const s = await sealedLedger();
    s.checkpoint('org:org_a', 0).sealed_at = at(12, 0);
    s.ledger.find((r) => r.id === 'r5')!.payload = 'x';
    const report = await s.verifyNow({ from: new Date(at(10, 30)), to: new Date(at(11, 0)) });
    expect(faultKinds(report)).toEqual(['org:org_a#0:signature', 'org:org_a#1:link']);
    expect(report.rows).toEqual([]);
    expect(report.totals.unmodified).toBe(1); // r4: window 10:00 is the one [10:30, 11:00) overlaps
  });

  it('limits the check to the named organizations, the deployment chain left out', async () => {
    const s = await sealedLedger();
    s.ledger.find((r) => r.id === 'r3')!.payload = 'x';
    s.ledger.find((r) => r.id === 'r5')!.payload = 'x';
    s.checkpoint('deployment', 0).sealed_at = at(12, 0);
    const report = await s.verifyNow({ orgs: ['org_b'] });
    expect(report.chains.map((c) => c.chain)).toEqual(['org:org_b']);
    expect(verdicts(report)).toEqual({ r5: 'modified' });
    expect(report.faults).toEqual([]);
  });
});

describe('redaction amendments (D7)', () => {
  const redaction = async (s: Awaited<ReturnType<typeof sealedLedger>>, rowId: string, rewritten: string) => {
    const cp = s.checkpoint('org:org_a', 0);
    const sealedValue = String(s.ledger.find((r) => r.id === rowId)!.payload);
    return {
      kind: 'redaction' as const,
      sealed_object: 'ledger_probe',
      tenant_id: 'org_a',
      amended_at: at(12, 40),
      checkpoint_sequence: 0,
      row_id: rowId,
      column_name: 'payload',
      sealed_commitment: await s.commitmentOf(cp, rowId, sealedValue),
      rewritten_commitment: await s.commitmentOf(cp, rowId, rewritten),
      rewritten_by: 'migrate audit-mail-body',
    };
  };

  it('reads a rewritten row redacted when a trusted amendment rebuilds its sealed leaf', async () => {
    const s = await sealedLedger();
    await s.amend(await redaction(s, 'r1', '[masked]'));
    s.ledger.find((r) => r.id === 'r1')!.payload = '[masked]';
    const report = await s.verifyNow();
    expect(verdicts(report)).toEqual({ r1: 'redacted' });
    expect(report.ok).toBe(true);
  });

  it('reads a row whose rewrite never landed unmodified, and lists the amendment as dangling', async () => {
    const s = await sealedLedger();
    const id = await s.amend(await redaction(s, 'r1', '[masked]'));
    const report = await s.verifyNow();
    expect(report.rows).toEqual([]);
    expect(report.dangling).toEqual([{ object: 'ledger_probe', chain: 'org:org_a', amendment: id, row: 'r1', column: 'payload', sequence: 0 }]);
    expect(report.ok).toBe(true);
  });

  it('ignores an amendment signed under a planted key: the row reads modified', async () => {
    const s = await sealedLedger();
    const planted = plantKey(s);
    const body = { ...(await redaction(s, 'r1', '[masked]')), signing_key_id: planted.fingerprint } as AmendmentSignedBody;
    s.hot.table('sys_audit_amendment').push(amendmentRow(body, { id: 'forged', signature: planted.sign(signedBodyBytes(body)) }));
    s.ledger.find((r) => r.id === 'r1')!.payload = '[masked]';
    const report = await s.verifyNow();
    expect(verdicts(report)).toEqual({ r1: 'modified' });
    expect(report.faults.map((f) => [f.kind, f.amendment])).toEqual([['untrusted_key', 'forged']]);
  });

  it('ignores an amendment for a row or a column the named checkpoint does not seal as a commitment', async () => {
    const s = await sealedLedger();
    await s.amend({ ...(await redaction(s, 'r1', '[masked]')), checkpoint_sequence: 1 }); // sequence 1 lists r4, not r1
    s.ledger.find((r) => r.id === 'r1')!.payload = '[masked]';
    // `action` enters the leaf in clear: an amendment naming it explains nothing, so r2 stays unmodified, never redacted.
    const cp = s.checkpoint('org:org_a', 0);
    await s.amend({ ...(await redaction(s, 'r2', '[masked]')), column_name: 'action', rewritten_commitment: await s.commitmentOf(cp, 'r2', 'update', 'action') });
    expect(verdicts(await s.verifyNow())).toEqual({ r1: 'modified' });
  });

  it('reads no amendment while sys_audit_amendment is not registered (P3 registers it)', async () => {
    const s = await sealedLedger({ objects: [LEDGER] });
    await s.amend(await redaction(s, 'r1', '[masked]'));
    s.ledger.find((r) => r.id === 'r1')!.payload = '[masked]';
    expect(verdicts(await s.verifyNow())).toEqual({ r1: 'modified' });
  });
});

describe('expiry amendments (D8)', () => {
  /** Expire org_a's sequence 0 (window 08:00): rows first, then the checkpoint — or stop between the two. */
  const expire = async (s: Awaited<ReturnType<typeof sealedLedger>>, options: { keep?: string; first?: number; last?: number; digest?: string; removeCheckpoint?: boolean; coveredTo?: string } = {}) => {
    const cp = s.checkpoint('org:org_a', 0);
    const body = checkpointBodyFromRow(cp);
    await s.amend({
      kind: 'expiry',
      sealed_object: 'ledger_probe',
      tenant_id: 'org_a',
      amended_at: new Date(s.clock.now).toISOString(),
      first_sequence: options.first ?? 0,
      last_sequence: options.last ?? 0,
      covered_from: body.window_start,
      covered_to: options.coveredTo ?? body.window_end,
      last_removed_digest: options.digest ?? checkpointDigest(body),
      policy: 'archive.keep',
      policy_value: options.keep ?? '7d',
    });
    for (const id of body.row_ids) s.ledger.splice(s.ledger.findIndex((r) => r.id === id), 1);
    if (options.removeCheckpoint !== false) s.checkpoints().splice(s.checkpoints().indexOf(cp), 1);
  };

  it('honours a prefix expired past the keep its own signature carries: no gap, no row reported', async () => {
    const s = await sealedLedger();
    s.clock.now = DAY0 + 30 * 24 * H;
    await expire(s);
    const report = await s.verifyNow();
    expect(report.faults).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('reads the rows a surviving checkpoint of an honoured range lists as expired (a sweep stopped midway)', async () => {
    const s = await sealedLedger();
    s.clock.now = DAY0 + 30 * 24 * H;
    await expire(s, { removeCheckpoint: false });
    s.ledger.push(row('r2', at(8, 20))); // the second of the two not yet deleted
    const report = await s.verifyNow();
    expect(verdicts(report)).toEqual({ r1: 'expired', r2: 'expired' });
    expect(report.ok).toBe(true);
  });

  it('refuses an expiry whose windows are not yet past its own keep: the range reads missing', async () => {
    const s = await sealedLedger();
    s.clock.now = DAY0 + 30 * 24 * H;
    await expire(s, { keep: '90d' });
    expect(faultKinds(await s.verifyNow())).toEqual(['org:org_a#-:expiry', 'org:org_a#0:gap']);
  });

  it('refuses an expiry that does not start at the chain front', async () => {
    const s = await sealedLedger();
    s.clock.now = DAY0 + 30 * 24 * H;
    await expire(s, { first: 1, last: 1 });
    expect(faultKinds(await s.verifyNow())).toEqual(['org:org_a#-:expiry', 'org:org_a#0:gap']);
  });

  it('refuses an expiry whose carried digest is not what the first remaining checkpoint links to', async () => {
    const s = await sealedLedger();
    s.clock.now = DAY0 + 30 * 24 * H;
    await expire(s, { digest: 'f'.repeat(64) });
    expect(faultKinds(await s.verifyNow())).toEqual(['org:org_a#1:link']);
  });

  it('never reads a checkpoint of an honoured range expired when its own window ends later than the range covers', async () => {
    const s = await sealedLedger();
    s.clock.now = DAY0 + 30 * 24 * H;
    // Sequences 0–1 of org_a, signed as covering only window 08:00: checkpoint 1 (window 10:00) was not expired by it.
    await expire(s, { last: 1, digest: checkpointDigest(checkpointBodyFromRow(s.checkpoint('org:org_a', 1))) });
    const report = await s.verifyNow();
    expect(faultKinds(report)).toEqual(['org:org_a#1:expiry']);
    expect(verdicts(report)).toEqual({}); // r4 is judged, and unmodified
  });

  it('reports an amendment stored under a chain other than its signed organization, as it does a checkpoint', async () => {
    const s = await sealedLedger();
    s.clock.now = DAY0 + 30 * 24 * H;
    await expire(s);
    const [stored] = s.hot.table('sys_audit_amendment');
    stored.chain_key = 'org:org_b';
    expect(faultKinds(await s.verifyNow())).toEqual(['org:org_a#-:chain_key']);
  });

  it('never reads a row written back into an expired window as expired: no checkpoint holds it', async () => {
    const s = await sealedLedger();
    s.clock.now = DAY0 + 30 * 24 * H;
    await expire(s);
    s.ledger.push(row('r1', at(8, 10)));
    expect(verdicts(await s.verifyNow())).toEqual({ r1: 'late!' });
  });
});

describe('the archive is read or the check does not run', () => {
  it('throws when a sealed object archives to a datasource this boot did not connect', async () => {
    const s = await sealedLedger();
    const engine = { ...s.engine, datasource: () => undefined };
    await expect(verifyAuditLedger({ engine, crypto: s.crypto })).rejects.toThrow(/archives to datasource 'archive', which this boot did not connect/);
    await expect(verifyAuditLedger({ engine: s.engine, crypto: s.crypto, archive: () => undefined })).rejects.toThrow(/did not connect/);
  });

  it("reads the hot store alone when the caller established that no archive exists ('none')", async () => {
    const s = await sealedLedger();
    const engine = { ...s.engine, datasource: () => undefined };
    const report = await verifyAuditLedger({ engine, crypto: s.crypto, now: () => s.clock.now, archive: () => 'none' });
    expect(report.ok).toBe(true);
    expect(report.totals.unmodified).toBe(5);
  });
});

describe('a ledger this boot does not register (#44794)', () => {
  /** The database of {@link sealedLedger}, read by a boot whose registry holds other objects. */
  const readBy = async (names: Array<{ name: string; fields?: unknown; lifecycle?: unknown }>, extra: { orgs?: string[]; from?: Date; to?: Date } = {}) => {
    const s = await sealedLedger();
    // A walk that never ends would starve the test's own timeout, so the store ends it.
    let reads = 0;
    const find = s.hot.find.bind(s.hot);
    s.hot.find = (object, query) => {
      if ((reads += 1) > 1_000) throw new Error('the check does not end: 1000 reads');
      return find(object, query);
    };
    let bundle: AuditProofBundle | undefined;
    const check = () => verifyAuditLedger({
      engine: { ...s.engine, registry: { getAllObjects: () => names } },
      crypto: s.crypto, now: () => s.clock.now, ...extra, onProofBundle: (b) => { bundle = b; },
    });
    return { s, check, bundleOf: () => JSON.parse(JSON.stringify(bundle)) as Record<string, unknown> };
  };
  const plain = { name: 'plain', fields: {} };

  it('names the ledger its stored checkpoints name, and does not pass', async () => {
    const { check } = await readBy([plain]);
    expect(await check()).toMatchObject({ ok: false, sealed: true, objects: [], unchecked: ['ledger_probe'], faults: [], rows: [] });
  });

  it('names each such ledger once, wherever its name sorts, and still judges the ones it registers', async () => {
    const { s, check } = await readBy([LEDGER, AMENDMENTS]);
    const [stored] = s.checkpoints();
    for (const sealed_object of ['zz_removed', 'aa_removed', 'zz_removed']) s.checkpoints().push({ ...stored, id: `cp_${s.checkpoints().length}`, sealed_object });
    const report = await check();
    expect(report).toMatchObject({ ok: false, objects: ['ledger_probe'], unchecked: ['aa_removed', 'zz_removed'], faults: [], rows: [] });
    expect(report.totals.unmodified).toBe(5);
  });

  it('names it only where the run\'s organizations have a chain of it, whatever the window range', async () => {
    expect((await (await readBy([plain], { orgs: ['org_b'] })).check()).unchecked).toEqual(['ledger_probe']);
    expect(await (await readBy([plain], { orgs: ['org_none'] })).check()).toMatchObject({ ok: true, unchecked: [] });
    expect((await (await readBy([plain], { from: new Date(DAY0 + 20 * H) })).check()).unchecked).toEqual(['ledger_probe']);
  });

  // `sealed_object` as a database may hold it: none of these is a name, and the sealer writes none.
  it.each([
    ['null', null],
    ['empty', ''],
    ['bytes that spell a registered name', Buffer.from('ledger_probe')],
    ['a number', 7],
  ])('counts a checkpoint whose sealed_object is %s, and does not pass on it', async (_kind, sealed_object) => {
    const { s, check } = await readBy([LEDGER, AMENDMENTS]);
    const [stored] = s.checkpoints();
    s.checkpoints().push({ ...stored, id: 'cp_x1', sealed_object }, { ...stored, id: 'cp_x2', sealed_object });
    const report = await check();
    expect(report).toMatchObject({ ok: false, unnamed_checkpoints: 2, unchecked: [], faults: [], rows: [] });
    expect(report.totals.unmodified).toBe(5);
  }, 10_000);

  it('still names every unregistered ledger beside such checkpoints, and says so where nothing else is sealed', async () => {
    const { s, check } = await readBy([LEDGER, AMENDMENTS]);
    const [stored] = s.checkpoints();
    for (const [i, sealed_object] of ['aa_removed', null, Buffer.from('mm'), 'zz_removed', ''].entries()) s.checkpoints().push({ ...stored, id: `cp_y${i}`, sealed_object });
    expect(await check()).toMatchObject({ ok: false, unnamed_checkpoints: 3, unchecked: ['aa_removed', 'zz_removed'] });
    s.checkpoints().splice(0, s.checkpoints().length, { ...stored, sealed_object: null });
    expect(await verifyAuditLedger({ engine: { ...s.engine, registry: { getAllObjects: () => [plain] } }, crypto: s.crypto, now: () => s.clock.now }))
      .toMatchObject({ ok: false, sealed: true, objects: [], unnamed_checkpoints: 1, unchecked: [] });
  }, 10_000);

  it('ends on a store whose comparison does not move past a name, and reads each checkpoint once', async () => {
    const { s, check } = await readBy([LEDGER, AMENDMENTS]);
    const [stored] = s.checkpoints();
    s.checkpoints().push({ ...stored, id: 'cp_z', sealed_object: 'zz_removed' });
    const find = s.hot.find.bind(s.hot);
    s.hot.find = (object, query) => {
      const name = (query.where as { sealed_object?: { $gt?: unknown } } | undefined)?.sealed_object;
      return find(object, name && typeof name === 'object' && '$gt' in name ? { ...query, where: { sealed_object: { $null: false } } } : query);
    };
    expect(await check()).toMatchObject({ ok: false, unnamed_checkpoints: 0, unchecked: ['zz_removed'] });
  }, 10_000);

  it('reads every checkpoint, past one page, of a store that cannot count', async () => {
    const { s, check } = await readBy([LEDGER, AMENDMENTS]);
    const [stored] = s.checkpoints();
    for (let i = 0; i < 500; i += 1) s.checkpoints().push({ ...stored, id: `cp_n${i}`, sealed_object: null });
    s.checkpoints().push({ ...stored, id: 'cp_zz', sealed_object: 'zz_removed' });
    Object.assign(s.hot, { count: undefined });
    expect(await check()).toMatchObject({ ok: false, unnamed_checkpoints: 500, unchecked: ['zz_removed'] });
  }, 10_000);

  it('carries what it left unchecked in a bundle of its own format, which does not pass offline either', async () => {
    const { s, check, bundleOf } = await readBy([plain]);
    s.checkpoints().push({ ...s.checkpoints()[0], id: 'cp_nameless', sealed_object: null });
    await check();
    const bundle = bundleOf();
    const offline = (value: unknown) => verifyAuditProofBundle(value, { trustedKeys: [s.keyId], now: () => s.clock.now });
    expect(bundle).toMatchObject({ format: AUDIT_PROOF_BUNDLE_PARTIAL_FORMAT, unchecked: ['ledger_probe'], unnamed_checkpoints: 1 });
    expect(await offline(bundle)).toMatchObject({ ok: false, sealed: true, unchecked: ['ledger_probe'], unnamed_checkpoints: 1 });
    expect(await offline({ ...bundle, unchecked: [] })).toMatchObject({ ok: false, unchecked: [], unnamed_checkpoints: 1 });
    await expect(offline({ ...bundle, unchecked: [''] })).rejects.toThrow(AuditProofBundleError);
    await expect(offline({ ...bundle, unnamed_checkpoints: -1 })).rejects.toThrow(AuditProofBundleError);
    await expect(offline({ ...bundle, unchecked: [], unnamed_checkpoints: 0 })).rejects.toThrow(AuditProofBundleError);
    // The format a reader without these keys admits never carries them.
    await expect(offline({ ...bundle, format: AUDIT_PROOF_BUNDLE_FORMAT })).rejects.toThrow(AuditProofBundleError);
  });

  it('keeps the first format for a run that checked everything, with neither key in it', async () => {
    const s = await sealedLedger();
    const bundle = await s.bundleNow();
    expect(bundle.format).toBe(AUDIT_PROOF_BUNDLE_FORMAT);
    expect(Object.keys(bundle)).toEqual(['format', 'checked_at', 'signer', 'scope', 'keys', 'objects']);
    expect(await verifyAuditProofBundle(bundle, { trustedKeys: [s.keyId], now: () => s.clock.now })).toMatchObject({ ok: true, unchecked: [], unnamed_checkpoints: 0 });
  });

  it('says which signer judged the run, and reads a bundle that does not say', async () => {
    const s = await sealedLedger();
    const { signer, ...without } = await s.bundleNow();
    expect(signer).toBe('local');
    const offline = (value: unknown) => verifyAuditProofBundle(value, { trustedKeys: [s.keyId], now: () => s.clock.now });
    expect(await offline(without)).toMatchObject({ ok: true });
    await expect(offline({ ...without, signer: 'other' })).rejects.toThrow(AuditProofBundleError);
  });
});

describe('the proof bundle: written by the live check (--out), judged offline (--bundle)', () => {
  type Bundle = { keys: Array<{ fingerprint: string; public_key: string }>; objects: Array<{ checkpoints: Array<Record<string, any>>; amendments: Array<Record<string, any>>; unsealed: unknown[] }> };
  const offline = (bundle: unknown, trustedKeys: string[], now?: number) =>
    verifyAuditProofBundle(bundle, { trustedKeys, ...(now === undefined ? {} : { now: () => now }) });
  const cpOf = (bundle: Bundle, chain: string, sequence: number) =>
    bundle.objects[0].checkpoints.find((c) => c.chain_key === chain && c.sequence === sequence)!;

  it('carries the trusted public key, every checkpoint and each judged row\'s leaf input — and no value, salt or seed', async () => {
    const s = await sealedLedger();
    const bundle = (await s.bundleNow()) as unknown as Bundle & AuditProofBundle;
    expect(bundle.format).toBe(AUDIT_PROOF_BUNDLE_FORMAT);
    expect(bundle.keys).toEqual([{ fingerprint: s.keyId, public_key: s.hot.table('sys_audit_signing_key')[0].public_key }]);
    expect(bundle.objects[0].checkpoints).toHaveLength(4);
    expect(cpOf(bundle, 'org:org_a', 0).leaves.map((l: Record<string, unknown>) => Object.keys(l).sort())).toEqual([
      ['action', 'created_at', 'id', 'payload', 'tenant_id'],
      ['action', 'created_at', 'id', 'payload', 'tenant_id'],
    ]);
    // Scan the bytes: no stored value of a value column, no seed (wrapped or open), no column salt, no private half.
    const text = JSON.stringify(bundle);
    const needles: string[] = s.ledger.map((r) => JSON.stringify(String(r.payload)).slice(1, -1));
    for (const secret of s.hot.table('sys_secret')) needles.push(String(secret.ciphertext));
    for (const cp of s.checkpoints()) {
      const body = checkpointBodyFromRow(cp);
      const handle = await readAuditSealSecret(s.engine, body.seed_handle);
      const opened = await s.crypto.decrypt(handle!, checkpointSeedContext(body.sealed_object, body.tenant_id, body.sequence));
      const seed = decodeCheckpointSeed(opened);
      needles.push(opened, seed.toString('hex'), seed.toString('base64'));
      for (const id of body.row_ids) {
        for (const column of ['payload', 'action']) {
          const salt = Buffer.from(columnSaltsOf(seed, 'ledger_probe')(id, column));
          needles.push(salt.toString('hex'), salt.toString('base64'));
        }
      }
    }
    for (const needle of needles) expect(text.includes(needle), `the bundle carries ${needle}`).toBe(false);
  });

  it('verifies offline under the right fingerprint (ok), and fails under a wrong one: the bundle\'s own key is never trusted', async () => {
    const s = await sealedLedger();
    const bundle = await s.bundleNow();
    const right = await offline(bundle, [s.keyId]);
    expect(right.ok).toBe(true);
    expect(right.totals.unmodified).toBe(5);
    const wrong = await offline(bundle, ['f'.repeat(64)]);
    expect(wrong.ok).toBe(false);
    expect(wrong.keys).toEqual({ trusted: [], untrusted: [s.keyId] });
    expect(new Set(wrong.faults.map((f) => f.kind))).toEqual(new Set(['untrusted_key']));
    // A checkpoint that holds nothing holds none of its present rows: each reads late and unsealed.
    expect(wrong.totals).toMatchObject({ unmodified: 0, late: 5, unsealed: 5 });
  });

  it('refuses a bundle with no trusted fingerprint, a fingerprint that is not one, or another format: no verdict', async () => {
    const s = await sealedLedger();
    const bundle = await s.bundleNow();
    await expect(offline(bundle, [])).rejects.toThrow(AuditProofBundleError);
    await expect(offline(bundle, ['not-a-key'])).rejects.toThrow(/is not a signing key fingerprint/);
    await expect(offline({ ...bundle, format: 'objectstack.audit.proof-bundle.v0' }, [s.keyId])).rejects.toThrow(/not a proof bundle: format/);
    await expect(offline({ ...bundle, objects: [{ object: 'ledger_probe', checkpoints: 'x' }] }, [s.keyId])).rejects.toThrow(AuditProofBundleError);
    const short = JSON.parse(JSON.stringify(bundle)) as Bundle;
    cpOf(short, 'org:org_a', 0).leaves.pop();
    await expect(offline(short, [s.keyId])).rejects.toThrow(/carries 1 leaf input\(s\) for 2 row id\(s\)/);
  });

  it('trusts a key the bundle carries only when it hashes to the fingerprint given', async () => {
    const s = await sealedLedger();
    const planted = plantKey(s);
    const bundle = (await s.bundleNow()) as unknown as Bundle;
    bundle.keys[0].public_key = s.hot.table('sys_audit_signing_key').find((k) => k.id === 'planted')!.public_key as string;
    const report = await offline(bundle, [s.keyId, planted.fingerprint]);
    expect(report.keys).toEqual({ trusted: [], untrusted: [s.keyId] });
    expect(report.ok).toBe(false);
  });

  it('reads a tampered bundle as tampered: a changed leaf modified, a dropped checkpoint a gap, dropped leaf inputs a seed fault', async () => {
    const s = await sealedLedger();
    const bundle = (await s.bundleNow()) as unknown as Bundle;
    const leaf = cpOf(bundle, 'org:org_a', 1).leaves[0];
    leaf.payload = await s.commitmentOf(s.checkpoint('org:org_a', 1), 'r4', '{"v":"forged"}');
    delete cpOf(bundle, 'org:org_b', 0).leaves;
    bundle.objects[0].checkpoints.splice(bundle.objects[0].checkpoints.indexOf(cpOf(bundle, 'org:org_a', 0)), 1);
    const report = await offline(bundle, [s.keyId]);
    expect(verdicts(report)).toEqual({ r4: 'modified' });
    expect(faultKinds(report)).toEqual(['org:org_a#0:gap', 'org:org_b#0:seed']);
    expect(report.faults.find((f) => f.kind === 'seed')!.message).toMatch(/the bundle carries no leaf inputs for it/);
    expect(report.ok).toBe(false);
  });

  it('judges an expiry offline by the policy value its own signature carries, at the offline check\'s time (D8)', async () => {
    const s = await sealedLedger();
    s.clock.now = DAY0 + 30 * 24 * H;
    const cp = s.checkpoint('org:org_a', 0);
    const body = checkpointBodyFromRow(cp);
    await s.amend({
      kind: 'expiry', sealed_object: 'ledger_probe', tenant_id: 'org_a', amended_at: new Date(s.clock.now).toISOString(),
      first_sequence: 0, last_sequence: 0, covered_from: body.window_start, covered_to: body.window_end,
      last_removed_digest: checkpointDigest(body), policy: 'archive.keep', policy_value: '7d',
    });
    for (const id of body.row_ids) s.ledger.splice(s.ledger.findIndex((r) => r.id === id), 1);
    s.checkpoints().splice(s.checkpoints().indexOf(cp), 1);
    const bundle = (await s.bundleNow()) as unknown as Bundle;
    expect((await offline(bundle, [s.keyId], s.clock.now)).ok).toBe(true);
    // Too early for its own keep: not honoured, so the expired range is a gap.
    expect(faultKinds(await offline(bundle, [s.keyId], DAY0 + 2 * 24 * H))).toEqual(['org:org_a#-:expiry', 'org:org_a#0:gap']);
    // A policy value changed in the bundle is no longer what was signed: the amendment is ignored.
    bundle.objects[0].amendments[0].policy_value = '1d';
    expect(faultKinds(await offline(bundle, [s.keyId], s.clock.now))).toEqual(['org:org_a#-:signature', 'org:org_a#0:gap']);
  });
});

describe('the anchor tells a store that did not answer from a key that does not open (D6)', () => {
  it('stops the run when the sys_secret row of a key\'s wrapped half cannot be read: no verdict, not an untrusted key', async () => {
    const s = await sealedLedger();
    const handle = String(s.hot.table('sys_audit_signing_key')[0].private_handle);
    const find = s.hot.find.bind(s.hot);
    s.hot.find = async (object, query) => {
      if (object === 'sys_secret' && (query.where as { id?: unknown } | undefined)?.id === handle) throw new Error('connection reset by peer');
      return find(object, query);
    };
    await expect(verifyAuditLedger({ engine: s.engine, crypto: s.crypto, now: () => s.clock.now })).rejects.toThrow(/connection reset by peer/);
  });

  it('reads a key whose wrapped half does not open as untrusted: the run finishes, and fails', async () => {
    const s = await sealedLedger();
    const handle = s.hot.table('sys_audit_signing_key')[0].private_handle;
    const secret = s.hot.table('sys_secret').find((r) => r.id === handle)!;
    const blob = Buffer.from(String(secret.ciphertext), 'base64');
    blob[blob.length - 1] ^= 0xff;
    secret.ciphertext = blob.toString('base64');
    const report = await verifyAuditLedger({ engine: s.engine, crypto: s.crypto, now: () => s.clock.now });
    expect(report.keys).toEqual({ trusted: [], untrusted: [s.keyId] });
    expect(new Set(report.faults.map((f) => f.kind))).toEqual(new Set(['untrusted_key']));
    expect(report.ok).toBe(false);
  });
});

/**
 * A host signer that signs ES256 (ECDSA P-256, SHA-256) the way a KMS-held key
 * does (Azure Key Vault's encoding, `r || s`), under the key id the amended
 * D4 gives an ES256 key: the SHA-256 of its SPKI DER. Its `trustedPublicKey`
 * answers for its own key and for every key it pins (ADR-0154 D6, amended):
 * the `{ fingerprint, public_key }` pairs of a proof bundle's `keys`.
 */
function es256HostSigner(pins: ReadonlyArray<{ fingerprint: string; public_key: string }> = []) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const keyId = createHash('sha256').update(spki).digest('hex');
  const pinned = new Map(pins.map((k) => [k.fingerprint, k.public_key]));
  const p1363 = (bytes: Uint8Array) => sign('sha256', bytes, { key: privateKey, dsaEncoding: 'ieee-p1363' });
  const signer: IAuditCheckpointSigner = {
    sign: async (bytes) => ({ keyId, signature: p1363(bytes).toString('base64') }),
    trustedPublicKey: async (id) => (id === keyId ? spki.toString('base64') : pinned.get(id) ?? null),
  };
  return { keyId, publicKey: spki.toString('base64'), signer, p1363, der: (bytes: Uint8Array) => sign('sha256', bytes, privateKey) };
}

/** The ledger of `sealedLedger`, sealed by `host` instead of the local key. */
async function hostSealedLedger(host: ReturnType<typeof es256HostSigner>) {
  const store = memoryEngine([LEDGER, AMENDMENTS] as never);
  const crypto = bindingCrypto();
  const now = DAY0 + 12 * H + 30 * 60_000;
  const sealer = new AuditSealer({ engine: store.engine, crypto, signer: () => host.signer, logger: recordingLogger(), now: () => now });
  store.hot.table('ledger_probe').push(row('r1', at(8, 10)), row('r2', at(8, 20)), row('r3', at(8, 30), null), row('r4', at(10, 5)), row('r5', at(11, 10), 'org_b'));
  await sealer.runPass();
  const checkpoint = (chain: string, sequence: number) => store.hot.table('sys_audit_checkpoint').find((r) => r.chain_key === chain && r.sequence === sequence)!;
  /** Re-sign a checkpoint row: `signing_key_id` set to `keyId`, the signature `signWith` makes over the new body. */
  const resign = (cp: Record<string, unknown>, keyId: string, signWith: (bytes: Uint8Array) => Buffer) => {
    const body = { ...checkpointBodyFromRow(cp), signing_key_id: keyId };
    cp.signing_key_id = keyId;
    cp.signature = signWith(signedBodyBytes(body)).toString('base64');
  };
  /** The live check under `trust` (default: the host's anchor), and its bundle re-judged offline under the trusted fingerprints. */
  const verifyNow = async (trust: Pick<IAuditCheckpointSigner, 'trustedPublicKey'> = host.signer) => {
    let bundle: AuditProofBundle | undefined;
    const report = await verifyAuditLedger({ engine: store.engine, crypto, trust, now: () => now, onProofBundle: (b) => { bundle = b; } });
    const copy = JSON.parse(JSON.stringify(bundle)) as AuditProofBundle;
    if (report.keys.trusted.length > 0) {
      expect(comparable(await verifyAuditProofBundle(copy, { trustedKeys: report.keys.trusted, now: () => now }))).toEqual(comparable(offlineOf(report)));
    }
    return { report, bundle: copy };
  };
  return { ...store, crypto, checkpoint, resign, verifyNow };
}

/** A public key of a type the amended D4 does not admit, in the encoding a host might answer it in, under its own fingerprint. */
function foreignKey(kind: 'P-384' | 'RSA' | 'P-256 compressed' | 'Ed25519 SPKI'): { keyId: string; publicKey: string; signWith: (bytes: Uint8Array) => Buffer } {
  const pair = (): { privateKey: KeyObject; publicKey: KeyObject } =>
    kind === 'P-384' ? generateKeyPairSync('ec', { namedCurve: 'P-384' })
      : kind === 'RSA' ? generateKeyPairSync('rsa', { modulusLength: 2048 })
        : kind === 'Ed25519 SPKI' ? generateKeyPairSync('ed25519')
          : generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { privateKey, publicKey } = pair();
  let der = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  if (kind === 'P-256 compressed') {
    // The same P-256 key, its point compressed: X9.62 0x02/0x03 || x, in the compressed-point SPKI prefix.
    const point = der.subarray(der.length - 65);
    const compressed = Buffer.concat([Buffer.from([0x02 + (point[64] & 1)]), point.subarray(1, 33)]);
    der = Buffer.concat([Buffer.from('3039301306072a8648ce3d020106082a8648ce3d030107032200', 'hex'), compressed]);
  }
  const signWith = (bytes: Uint8Array) =>
    kind === 'Ed25519 SPKI' ? sign(null, bytes, privateKey)
      : kind === 'RSA' ? sign('sha256', bytes, privateKey)
        : sign('sha256', bytes, { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return { keyId: createHash('sha256').update(der).digest('hex'), publicKey: der.toString('base64'), signWith };
}

describe('an ES256 host signer: the trusted key\'s type decides the algorithm (ADR-0154 D4, D6, amended)', () => {
  it('verifies a ledger an ES256 host signer sealed, live under its anchor and offline under its fingerprint', async () => {
    const host = es256HostSigner();
    const s = await hostSealedLedger(host);
    expect(s.checkpoint('org:org_a', 0).signing_key_id).toBe(host.keyId);
    const { report, bundle } = await s.verifyNow();
    expect(report.faults).toEqual([]);
    expect(report.totals.unmodified).toBe(5);
    expect(report.keys).toEqual({ trusted: [host.keyId], untrusted: [] });
    expect(report.ok).toBe(true);
    // The bundle carries the ES256 key as its SPKI DER, under the fingerprint of exactly those bytes.
    expect(bundle.keys).toEqual([{ fingerprint: host.keyId, public_key: host.publicKey }]);
  });

  it('refuses a forged ES256 signature: the checkpoint holds nothing', async () => {
    const host = es256HostSigner();
    const s = await hostSealedLedger(host);
    const cp = s.checkpoint('org:org_a', 0);
    const forged = Buffer.from(String(cp.signature), 'base64');
    forged[10] ^= 0x01;
    cp.signature = forged.toString('base64');
    const { report } = await s.verifyNow();
    expect(faultKinds(report)).toContain('org:org_a#0:signature');
    expect(verdicts(report)).toMatchObject({ r1: 'late!', r2: 'late!' });
    expect(report.ok).toBe(false);
  });

  it('refuses a valid ES256 signature in DER encoding: one encoding, r || s', async () => {
    const host = es256HostSigner();
    const s = await hostSealedLedger(host);
    s.resign(s.checkpoint('org:org_a', 0), host.keyId, host.der);
    const { report } = await s.verifyNow();
    expect(faultKinds(report)).toContain('org:org_a#0:signature');
    expect(report.ok).toBe(false);
  });

  it.each(['P-384', 'RSA', 'P-256 compressed', 'Ed25519 SPKI'] as const)(
    'trusts no %s key the anchor answers, though the record it signed is otherwise valid: it fails closed',
    async (kind) => {
      const host = es256HostSigner();
      const s = await hostSealedLedger(host);
      const foreign = foreignKey(kind);
      s.resign(s.checkpoint('org:org_a', 0), foreign.keyId, foreign.signWith);
      const anchor = { trustedPublicKey: async (id: string) => (id === foreign.keyId ? foreign.publicKey : host.signer.trustedPublicKey(id)) };
      const { report } = await s.verifyNow(anchor);
      expect(report.keys.untrusted).toEqual([foreign.keyId]);
      expect(faultKinds(report)).toContain('org:org_a#0:untrusted_key');
      expect(report.ok).toBe(false);
    },
  );

  it('never verifies an Ed25519 signature under an EC key: the record cannot choose the algorithm', async () => {
    const host = es256HostSigner();
    const s = await hostSealedLedger(host);
    const ed = generateKeyPairSync('ed25519');
    // 64 bytes, the length of an r || s signature, made by Ed25519 over the right body.
    s.resign(s.checkpoint('org:org_a', 0), host.keyId, (bytes) => sign(null, bytes, ed.privateKey));
    const { report } = await s.verifyNow();
    expect(faultKinds(report)).toContain('org:org_a#0:signature');
    expect(report.ok).toBe(false);
  });

  it('trusts no key the anchor answers under an id its bytes do not hash to: the id binds the key and its type', async () => {
    const host = es256HostSigner();
    const s = await hostSealedLedger(host);
    const alias = 'a'.repeat(64);
    s.resign(s.checkpoint('org:org_a', 0), alias, host.p1363);
    const anchor = { trustedPublicKey: async (id: string) => (id === alias ? host.publicKey : host.signer.trustedPublicKey(id)) };
    const { report } = await s.verifyNow(anchor);
    expect(report.keys.untrusted).toEqual([alias]);
    expect(faultKinds(report)).toContain('org:org_a#0:untrusted_key');
  });
});

describe('a host signer that takes over pins the local keys (ADR-0154 D6, amended)', () => {
  /** A key D6's own derivation trusts: its private half wrapped under its fingerprint, as a master-key holder could plant it. */
  async function plantOpeningKey(s: Awaited<ReturnType<typeof sealedLedger>>) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const raw = Buffer.from((publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url');
    const fingerprint = createHash('sha256').update(raw).digest('hex');
    const context = signingKeyContext(fingerprint);
    const handle = await s.crypto.encrypt((privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer).toString('base64'), context);
    await writeAuditSealSecret(s.engine, handle, context);
    s.hot.table('sys_audit_signing_key').push({ id: 'planted', fingerprint, public_key: raw.toString('base64'), private_handle: handle.id, status: 'retired', created_at: at(0, 0), retired_at: at(0, 1) });
    return { fingerprint, signWith: (bytes: Uint8Array) => sign(null, bytes, privateKey) };
  }

  it('keeps the checkpoints the local key signed trusted after the switch, and a key planted after it untrusted', async () => {
    const s = await sealedLedger();
    // Before the switch: the operator's `os audit verify --out` lists each trusted fingerprint with its public key.
    const pins = (await s.bundleNow()).keys;
    expect(pins.map((k) => k.fingerprint)).toEqual([s.keyId]);
    const host = es256HostSigner(pins);
    // The switch: the host signer seals the next window, continuing the same chains.
    s.clock.now = DAY0 + 14 * H + 30 * 60_000;
    s.ledger.push(row('r6', at(13, 10)));
    const hostSealer = new AuditSealer({ engine: s.engine, crypto: s.crypto, signer: () => host.signer, logger: recordingLogger(), now: () => s.clock.now });
    await hostSealer.runPass();
    expect(s.checkpoint('org:org_a', 2).signing_key_id).toBe(host.keyId);
    expect(s.checkpoint('org:org_a', 0).signing_key_id).toBe(s.keyId);

    const live = (trust: Pick<IAuditCheckpointSigner, 'trustedPublicKey'>) => verifyAuditLedger({ engine: s.engine, crypto: s.crypto, trust, now: () => s.clock.now });
    let bundle: AuditProofBundle | undefined;
    const report = await verifyAuditLedger({ engine: s.engine, crypto: s.crypto, trust: host.signer, now: () => s.clock.now, onProofBundle: (b) => { bundle = b; } });
    expect(report.faults).toEqual([]);
    expect(report.totals.unmodified).toBe(6);
    expect(bundle?.signer).toBe('registered');
    expect(report.keys).toEqual({ trusted: [s.keyId, host.keyId].sort(), untrusted: [] });
    expect(report.ok).toBe(true);
    const offline = await verifyAuditProofBundle(JSON.parse(JSON.stringify(bundle)), { trustedKeys: [s.keyId, host.keyId], now: () => s.clock.now });
    expect(comparable(offline)).toEqual(comparable(offlineOf(report)));

    // A key planted after the switch — one D6's own derivation would trust — signs nothing the host anchor vouches for.
    const planted = await plantOpeningKey(s);
    expect(await trustedSigningKey(s.engine, s.crypto, planted.fingerprint)).not.toBeNull();
    const cp = s.checkpoint('deployment', 0);
    const body = { ...checkpointBodyFromRow(cp), signing_key_id: planted.fingerprint };
    cp.signing_key_id = planted.fingerprint;
    cp.signature = planted.signWith(signedBodyBytes(body)).toString('base64');
    const tampered = await live(host.signer);
    expect(tampered.keys.untrusted).toEqual([planted.fingerprint]);
    expect(faultKinds(tampered)).toEqual(['deployment#0:untrusted_key']);
    expect(tampered.ok).toBe(false);
  });

  it('reads the local key\'s checkpoints untrusted under a host signer that pins nothing: the pin is the host\'s duty', async () => {
    const s = await sealedLedger();
    const host = es256HostSigner();
    const report = await verifyAuditLedger({ engine: s.engine, crypto: s.crypto, trust: host.signer, now: () => s.clock.now });
    expect(report.keys).toEqual({ trusted: [], untrusted: [s.keyId] });
    expect(new Set(report.faults.map((f) => f.kind))).toEqual(new Set(['untrusted_key']));
    expect(report.ok).toBe(false);
  });
});
