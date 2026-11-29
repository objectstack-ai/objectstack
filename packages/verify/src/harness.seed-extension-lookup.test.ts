// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #36274 — a `bootStack` boot of a compiled artifact seeds the way
 * `objectstack dev` seeds it, so it can pin a seed defect the real boot shows.
 *
 * The shape is #35254's: a module package adds a lookup to the app package's
 * object through `objectExtensions`, and seeds it by the target's natural key.
 * On `os dev` the metadata service holds each object as its own package wrote
 * it (the artifact door loads it before the app seeds), so the extension's
 * lookup is in the engine's folded schema only, and the seed loader resolved
 * the natural key only once it read the engine first (PR #36272).
 *
 * Measured before this change (`origin/main` eec2bc3e, the resolver of
 * `8925d5bc^` put back): both `bootStack` legs below stored the quote's id, and
 * the metadata service's copy read at seed time carried `quote_ref`. The
 * `MetadataPlugin` that loads the artifact was registered after the app (a
 * caller's, in the `extraPlugins` slot) or not composed at all (the
 * `artifact` option), so the seed read ObjectQL's bridged, folded copy. A
 * `createStandaloneStack` boot of the same artifact (the `os dev` composition)
 * read `quote_ref` absent from that copy at seed time.
 *
 * Every leg has a CONTROL: `account_ref`, the lookup the owning package
 * authored on the same object. The `metadata` assertion is the precondition:
 * the boot holds the copy `os dev` holds, or the seed pin proves nothing.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/service-datasource';
import '@objectstack/service-automation';
import { MetadataPlugin } from '@objectstack/metadata';
import { composeStacks, defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from './harness.js';

const BOOT_TIMEOUT = 120_000;
const APP = 'com.example.sxl.app';
const MOD = 'com.example.sxl.mod';

/** The two-package artifact, built again per call: the instance rule keys on identity. */
function artifact(): Record<string, unknown> {
  const app = {
    manifest: { id: APP, namespace: 'sxl', name: 'sxl_app', version: '1.0.0', type: 'app' },
    objects: [
      { name: 'sxl_account', label: 'Account', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } },
      {
        name: 'sxl_order',
        label: 'Order',
        sharingModel: 'public_read_write',
        fields: {
          name: { type: 'text', label: 'Name' },
          account_ref: { type: 'lookup', label: 'Account', reference: 'sxl_account' },
        },
      },
    ],
    data: [{ object: 'sxl_account', mode: 'upsert', externalId: 'name', records: [{ name: 'Acme' }] }],
  };
  const mod = {
    manifest: {
      id: MOD, namespace: 'sxl', name: 'sxl_mod', version: '1.0.0', type: 'module', dependencies: { [APP]: '^1.0.0' },
    },
    objects: [{ name: 'sxl_quote', label: 'Quote', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } }],
    objectExtensions: [{ extend: 'sxl_order', fields: { quote_ref: { type: 'lookup', label: 'Quote', reference: 'sxl_quote' } } }],
    data: [
      { object: 'sxl_quote', mode: 'upsert', externalId: 'name', records: [{ name: 'Acme Quote' }] },
      { object: 'sxl_order', mode: 'upsert', externalId: 'name', records: [{ name: 'O-1', account_ref: 'Acme', quote_ref: 'Acme Quote' }] },
    ],
  };
  // JSON, as an artifact is: the inputs carry no callable to lose.
  return JSON.parse(
    JSON.stringify(
      composeStacks(
        [defineStack(app as never), defineStack(mod as never, { artifactObjects: ['sxl_account', 'sxl_order'] } as never)],
        { manifest: 'preserve' },
      ),
    ),
  ) as Record<string, unknown>;
}

interface Reading {
  quoteRef: unknown;
  accountRef: unknown;
  quoteId: unknown;
  accountId: unknown;
  /** Whether the metadata service's copy of the order carries the extension's field. */
  metadataCopyHasQuoteRef: boolean;
}

async function read(stack: VerifyStack): Promise<Reading> {
  const [order] = await stack.rows('sxl_order');
  const [quote] = await stack.rows('sxl_quote');
  const [account] = await stack.rows('sxl_account');
  const copy = (await stack.kernel.getService<{ getObject(name: string): Promise<any> }>('metadata').getObject('sxl_order')) as
    | { fields?: Record<string, unknown> }
    | undefined;
  return {
    quoteRef: order?.quote_ref,
    accountRef: order?.account_ref,
    quoteId: quote?.id,
    accountId: account?.id,
    metadataCopyHasQuoteRef: Boolean(copy?.fields && 'quote_ref' in copy.fields),
  };
}

let dir: string;
let path: string;
const readings = new Map<string, Reading>();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'verify-seed-extension-lookup-'));
  path = join(dir, 'objectstack.json');
  writeFileSync(path, JSON.stringify(artifact()));

  // The `artifact` option: verify's own door.
  const viaArtifact = await bootStack(artifact(), { artifact: path, hostRoot: dir });
  try {
    readings.set('artifact', await read(viaArtifact));
  } finally {
    await viaArtifact.stop();
  }

  // A caller's `MetadataPlugin` over the artifact: the dogfood suites' shape.
  const viaCallerDoor = await bootStack(artifact(), {
    hostRoot: dir,
    extraPlugins: [
      new MetadataPlugin({
        rootDir: dir, watch: false, artifactWatch: false, registerSystemObjects: false,
        artifactSource: { mode: 'local-file', path },
      }),
    ],
  });
  try {
    readings.set('caller-door', await read(viaCallerDoor));
  } finally {
    await viaCallerDoor.stop();
  }
}, BOOT_TIMEOUT * 2);

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('[#36274] a bootStack artifact boot seeds a lookup another package adds through objectExtensions as os dev does', () => {
  for (const leg of ['artifact', 'caller-door'] as const) {
    it(`${leg}: the metadata service holds the order as its package wrote it, without the extension's field`, () => {
      expect(readings.get(leg)?.metadataCopyHasQuoteRef).toBe(false);
    });

    it(`${leg}: the extension's lookup stores the quote's id, not its natural key`, () => {
      const r = readings.get(leg)!;
      expect(r.quoteId).toEqual(expect.any(String));
      expect(r.quoteRef).toBe(r.quoteId);
    });

    it(`${leg}: CONTROL — the owner's own lookup stores the account's id`, () => {
      const r = readings.get(leg)!;
      expect(r.accountId).toEqual(expect.any(String));
      expect(r.accountRef).toBe(r.accountId);
    });
  }
});
