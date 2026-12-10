// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40622: template mode's fresh copy (`iteratedManifest`) is built from what
 * `HttpApp.metadataAsArtifact` reads. The platform's doc list omits each doc's
 * `content` unless the read says `?include=content` (ADR-0046,
 * `packages/rest/src/meta-item-read-gate.ts` step 6), and the install door
 * refuses a doc without it. Against a loopback stand-in for
 * `GET /api/v1/meta/TYPE` that slims the doc list exactly so, a served set
 * holding a doc must round-trip with its `content` intact. No network beyond
 * 127.0.0.1.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HttpApp } from '../../src/runner/app.js';
import { iteratedManifest } from '../../src/runner/iterated-manifest.js';

const GUIDE = { name: 'demoorder_guide', label: 'Order guide', content: '# How an order is placed\n\nPick a customer, then add lines.' };
const OBJECT = { name: 'demoorder_order', label: 'Order', fields: {} };

describe('#40622: a served doc round-trips through iteratedManifest with its content', () => {
  const paths: string[] = [];
  let server: Server;
  let app: HttpApp;

  beforeAll(async () => {
    server = createServer((req, res) => {
      paths.push(req.url ?? '');
      const url = new URL(req.url ?? '/', 'http://x');
      const type = url.pathname.replace('/api/v1/meta/', '');
      let items: unknown[] = [];
      if (type === 'doc') {
        // ADR-0046: the list slims `content` away unless `?include=content`.
        items = url.searchParams.get('include') === 'content' ? [GUIDE] : [{ name: GUIDE.name, label: GUIDE.label }];
      } else if (type === 'object') items = [OBJECT];
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ items }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    app = new HttpApp({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, adminEmail: 'a', adminPassword: 'b' });
  });

  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('reads the doc list with ?include=content and every other list as before', async () => {
    paths.length = 0;
    await app.metadataAsArtifact(['objects', 'docs']);
    expect(paths).toEqual(['/api/v1/meta/object', '/api/v1/meta/doc?include=content']);
  });

  it('the fresh copy carries the doc with the content it was installed with', async () => {
    const installed = { manifest: { id: 'com.example.demoorder' }, objects: [OBJECT], docs: [GUIDE] };
    const served = await app.metadataAsArtifact(['objects', 'docs']);
    const copy = iteratedManifest(installed, served);
    expect(copy.docs).toEqual([GUIDE]);
    expect(copy.objects).toEqual([OBJECT]);
  });
});
