// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — an install-local `purge-sample-data` keeps the records
// people added under a sample record (#43160).
//
// ## What was measured before the fix, on this boot
//
// The example CRM installed (28 sample rows), then one line item added over the
// data API to the sample opportunity "Acme — Q3 Platform Renewal". The count
// answered 28, the purge deleted the opportunity with the others, and the
// engine's cascade took the line item (its `opportunity` is a master-detail).
// No answer mentioned it.
//
// ## What this file pins, through the real doors
//
//   1. the line item is there after the purge, on its opportunity, and so are
//      the account the opportunity belongs to and nothing else of the sample
//      set;
//   2. the count before the purge is the number the purge then deletes, and
//      both answers carry the kept rows by reason;
//   3. the listing still says the package has sample data, and the ledger still
//      records the purge, so a restart does not bring the others back;
//   4. a comment a person put on a sample record is never deleted, and does not
//      keep the sample record: it names its record in a text, not a relation;
//   5. an ordinary sample install holds nothing: with the line item gone, the
//      next purge deletes the rest.
//
// The per-relation pins are on a real engine in
// `packages/cloud-connection/src/marketplace-install-local-purge-guard.test.ts`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { type VerifyStack } from '@objectstack/verify';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { LocalManifestSource, MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { bootShowcase } from './showcase-boot.js';
import { buildShapedArtifact } from './build-shaped-artifact.js';

const SYS = { isSystem: true } as ExecutionContext;
const CRM = 'com.example.crm';
const DOOR = `/marketplace/install-local/${CRM}`;
const SEEDED = ['crm_account', 'crm_contact', 'crm_opportunity', 'crm_lead', 'crm_activity'];
const SEED_TOTAL = 28;
const DEAL = 'Acme — Q3 Platform Renewal';

describe('dogfood: a purge keeps the records people added under a sample record', () => {
  let stack: VerifyStack;
  let storageDir: string;
  let ql: IObjectQLEngine;
  let token: string;

  const rows = (object: string, where?: Record<string, unknown>) => ql.find(object, { ...(where ? { where } : {}), context: SYS });
  const call = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    const answer: any = await res.json().catch(() => null);
    expect(res.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
    return answer;
  };
  const sampleRowsLeft = async () => (await Promise.all(SEEDED.map((object) => rows(object)))).flat().length;

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-purge-keeps-'));
    stack = await bootShowcase({
      extraPlugins: [new AuditPlugin(), new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    ql = stack.kernel.getService<IObjectQLEngine>('objectql');
    token = await stack.signIn();
    const { artifact } = buildShapedArtifact(crmStack as unknown as Record<string, unknown>);
    const { id, version } = artifact.manifest as { id?: string; version?: string };
    await call('POST', '/marketplace/install-local', { manifest: { ...artifact, id, version } });
    expect(await sampleRowsLeft()).toBe(SEED_TOTAL);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('a line item a person added to a sample opportunity survives, with the opportunity and its account', async () => {
    const [deal] = await rows('crm_opportunity', { name: DEAL });
    const [lead] = await rows('crm_lead');
    await call('POST', '/data/crm_opportunity_line_item', { opportunity: deal.id, product: 'Mine', quantity: 2, unit_price: 10 });
    await call('POST', '/data/sys_comment', { thread_id: `crm_lead:${lead.id}`, body: 'my comment' });

    const kept = { count: 2, holdingRecords: 1, needed: 1 };
    expect((await call('GET', `${DOOR}/sample-data`)).data).toEqual({ manifestId: CRM, count: SEED_TOTAL - 2, unidentified: 0, kept });
    expect((await call('POST', `${DOOR}/purge-sample-data`, {})).data).toEqual({
      manifestId: CRM, deleted: SEED_TOTAL - 2, skipped: 0, errors: 0, kept, withSampleData: true,
    });

    expect((await rows('crm_opportunity_line_item')).map((r) => [r.product, r.opportunity])).toEqual([['Mine', deal.id]]);
    expect((await rows('crm_opportunity')).map((r) => r.id)).toEqual([deal.id]);
    expect((await rows('crm_account')).map((r) => r.id)).toEqual([deal.account]);
    expect(await sampleRowsLeft()).toBe(2);

    // The lead carried only a comment: it went, the comment is there.
    expect(await rows('sys_comment', { body: 'my comment' })).toHaveLength(1);
  });

  it('the listing still says sample data is here, and the ledger still records the purge', async () => {
    const { data } = await call('GET', '/marketplace/install-local');
    expect(data.items.find((i: any) => i.manifestId === CRM)?.withSampleData).toBe(true);
    expect(new LocalManifestSource(storageDir).read(CRM).entry).toMatchObject({ withSampleData: true, sampleDataPurged: true });
  });

  it('with the line item gone, the next purge deletes the rest', async () => {
    const [mine] = await rows('crm_opportunity_line_item');
    await ql.delete('crm_opportunity_line_item', { where: { id: mine.id }, context: SYS });
    expect((await call('GET', `${DOOR}/sample-data`)).data).toEqual({ manifestId: CRM, count: 2, unidentified: 0 });
    expect((await call('POST', `${DOOR}/purge-sample-data`, {})).data).toEqual({
      manifestId: CRM, deleted: 2, skipped: SEED_TOTAL - 2, errors: 0, withSampleData: false,
    });
    expect(await sampleRowsLeft()).toBe(0);
  });
});
