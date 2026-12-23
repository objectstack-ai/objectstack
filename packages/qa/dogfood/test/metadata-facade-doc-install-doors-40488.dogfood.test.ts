// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#40488] What `kernel.getService('metadata').get('doc', NAME)` answers through
// the marketplace doors an administrator uses on a running server, over real
// HTTP: `POST /marketplace/install-local` (a late install) and
// `DELETE /marketplace/install-local/ID` (its uninstall). The enable, disable
// and `DELETE /packages/ID` half is
// `packages/runtime/src/domains/meta-facade-read-real-doors-40488.test.ts`,
// whose header states the whole measurement.
//
// Here: neither door writes a doc to the metadata service. It keeps answering
// the booted artifact's doc, and answers nothing for a doc only an installed
// package ships. An installed package is the only kind these doors uninstall,
// so the metadata service never keeps the doc of an uninstalled package: a
// booted one is refused (`404` here, `422` on `DELETE /packages/ID`).
//
// Its answer is pinned only where it is right (one enabled holder, booted).
// ⛔ The nothing it answers for an installed package is reported on the card,
// not pinned; the CONTROL there is the read doors' own answer.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import type { IMetadataService, IObjectQLEngine } from '@objectstack/spec/contracts';

const HOST = 'com.qa.host';
/** Shipped by the booted artifact. */
const BETA = 'com.qa.beta';
/** Installed and uninstalled over HTTP. */
const GAMMA = 'com.qa.gamma';
const NAME = 'shared_doc';
/** A doc only the installed package ships. */
const GAMMA_ONLY = 'gamma_only';
const ROUTE = '/marketplace/install-local';

const host = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
const doc = (name: string, label: string) => ({ name, label, content: `# ${label}` });

describe('dogfood: the metadata facade\'s doc read across an install-local install and uninstall', () => {
  let stack: VerifyStack;
  let root: string;
  let token: string;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dogfood-metadata-facade-doc-'));
    writeFileSync(join(root, 'objectstack.json'), JSON.stringify({
      manifest: host, objects: [], views: [], apps: [], flows: [], requires: [],
      packages: [
        { manifest: host },
        { manifest: { id: BETA, name: 'beta', namespace: 'beta', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' }, docs: [doc(NAME, 'beta doc')] } },
      ],
    }));
    stack = await bootStack({ manifest: host }, {
      hostRoot: root,
      artifact: 'objectstack.json',
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(root, 'installed') })],
    });
    token = await stack.signIn();
  }, 120_000);

  afterAll(async () => {
    await stack?.stop();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /** Whose doc the plain read serves: its label, or the refusal's status. */
  const served = async (name: string, packageId?: string) => {
    const res = await stack.apiAs(token, 'GET', `/meta/doc/${name}${packageId ? `?package=${packageId}` : ''}`);
    const body: any = await res.json();
    return res.status === 200 ? (body?.data ?? body)?.item?.label : res.status;
  };

  const act = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, body: await res.json().catch(() => null) as any };
  };

  const install = async () => {
    const answer = await act('POST', ROUTE, {
      manifest: { id: GAMMA, name: 'gamma', namespace: 'gamma', version: '1.0.0', type: 'app', docs: [doc(NAME, 'gamma doc'), doc(GAMMA_ONLY, 'gamma only')] },
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  };
  const uninstall = async () => {
    const answer = await act('DELETE', `${ROUTE}/${GAMMA}`);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect((answer.body?.data?.cleanups ?? []).filter((o: { success?: unknown }) => o.success !== true)).toEqual([]);
  };

  /** The metadata service answers beta's doc from its own copy: a read that went to the engine registry instead reds here. */
  const expectFacadeBeta = async (when: string) => {
    const facade = await stack.kernel.getService<IMetadataService>('metadata').get('doc', NAME) as { label?: unknown; _packageId?: unknown } | undefined;
    expect([when, facade?.label, facade?._packageId]).toEqual([when, 'beta doc', BETA]);
    const registry = stack.kernel.getService<IObjectQLEngine>('objectql').registry as unknown as { getItem(type: string, name: string, packageId: string): unknown };
    expect(facade, `${when}: the metadata service's own copy`).not.toBe(registry.getItem('doc', NAME, BETA));
  };

  it('a second holder installed, then uninstalled: the facade answers the remaining booted holder\'s doc, and the doors refuse, then answer it', async () => {
    await expectFacadeBeta('at boot');
    expect(await served(NAME)).toBe('beta doc');

    await install();
    // CONTROL: two enabled holders, no environment entry.
    expect([await served(NAME), await served(NAME, BETA), await served(NAME, GAMMA)]).toEqual([409, 'beta doc', 'gamma doc']);

    await uninstall();
    await expectFacadeBeta('after the uninstall');
    expect(await served(NAME)).toBe('beta doc');
  });

  it('CONTROL a doc only the installed package ships: the doors answer it from the install, and 404 from the uninstall', async () => {
    expect(await served(GAMMA_ONLY)).toBe(404);
    await install();
    expect([await served(GAMMA_ONLY), await served(GAMMA_ONLY, GAMMA)]).toEqual(['gamma only', 'gamma only']);
    await uninstall();
    expect([await served(GAMMA_ONLY), await served(GAMMA_ONLY, GAMMA)]).toEqual([404, 404]);
  });

  it('a booted package is no install of this door: its uninstall is refused, and the facade and the doors still answer its doc', async () => {
    const refused = await act('DELETE', `${ROUTE}/${BETA}`);
    expect([refused.status, refused.body?.error?.code]).toEqual([404, 'RESOURCE_NOT_FOUND']);
    await expectFacadeBeta('after the refused uninstall');
    expect(await served(NAME)).toBe('beta doc');
  });

  // Last: the row stays for the rest of the boot.
  it('beside a package-less stored row: the environment\'s doc answers while two hold the name, and the remaining booted holder\'s, the facade\'s included, once the second is uninstalled', async () => {
    const ql = stack.kernel.getService<IObjectQLEngine>('objectql');
    await ql.insert('sys_metadata', {
      type: 'doc', name: NAME, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
      metadata: JSON.stringify({ name: NAME, label: 'environment doc', content: '# env' }),
    }, { context: { isSystem: true } } as never);
    // The list read hydrates the stored rows into the engine registry, as the
    // boot does for a row it finds at rest.
    expect((await act('GET', '/meta/doc')).status).toBe(200);
    await expectFacadeBeta('beside the row');
    expect(await served(NAME)).toBe('beta doc');

    await install();
    expect([await served(NAME), await served(NAME, BETA), await served(NAME, GAMMA)]).toEqual(['environment doc', 'beta doc', 'gamma doc']);

    await uninstall();
    await expectFacadeBeta('beside the row, after the uninstall');
    expect(await served(NAME)).toBe('beta doc');
  });
});
