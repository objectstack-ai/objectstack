// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A fake Gotenberg for the preview tests: a real HTTP server on a loopback
 * port that answers `POST /forms/libreoffice/convert` and `GET /version` the
 * way the test tells it to, and records every request it received.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** What the fake answers a conversion with. */
export type FakeConversionAnswer =
  | { kind: 'pdf'; body?: string }
  | { kind: 'status'; status: number; body?: string }
  | { kind: 'hang' };

export interface FakeConverterRequest {
  method: string;
  path: string;
  authorization: string | undefined;
  /** The raw multipart body, as latin1 text (file names and form fields are readable in it). */
  body: string;
}

export interface FakeConverter {
  url: string;
  requests: FakeConverterRequest[];
  /** Conversion requests only. */
  conversions(): FakeConverterRequest[];
  answer: FakeConversionAnswer;
  version: string;
  /** Delay before answering a conversion, in ms. */
  delayMs: number;
  /** The most conversions the fake held open at once. */
  peakInFlight: number;
  close(): Promise<void>;
}

export const FAKE_PDF = '%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n';

export async function startFakeConverter(): Promise<FakeConverter> {
  const hanging: ServerResponse[] = [];
  let inFlight = 0;
  const fake: FakeConverter = {
    url: '',
    requests: [],
    conversions: () => fake.requests.filter((r) => r.path === '/forms/libreoffice/convert'),
    answer: { kind: 'pdf' },
    version: '8.0.0',
    delayMs: 0,
    peakInFlight: 0,
    close: async () => {
      for (const res of hanging) res.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0];
      fake.requests.push({
        method: req.method ?? '',
        path,
        authorization: req.headers.authorization,
        body: Buffer.concat(chunks).toString('latin1'),
      });
      if (path === '/version') {
        res.writeHead(200, { 'content-type': 'text/plain' }).end(fake.version);
        return;
      }
      // Gotenberg 9 refuses a form field it does not know (its 8.x page-range
      // name included), so the fake does too: a renamed field fails here.
      const body = fake.requests[fake.requests.length - 1].body;
      const fields = [...body.matchAll(/form-data; name="([^"]+)"/g)].map((m) => m[1]);
      const unknown = fields.find((f) => !['files', 'singlePage', 'nativePages'].includes(f));
      const answer: FakeConversionAnswer = unknown
        ? { kind: 'status', status: 400, body: `Invalid form data: form field '${unknown}' is unknown to this route` }
        : fake.answer;
      inFlight += 1;
      fake.peakInFlight = Math.max(fake.peakInFlight, inFlight);
      res.on('close', () => { inFlight -= 1; });
      const send = (): void => {
        if (answer.kind === 'hang') {
          hanging.push(res);
          return;
        }
        if (answer.kind === 'pdf') {
          res.writeHead(200, { 'content-type': 'application/pdf' }).end(answer.body ?? FAKE_PDF);
          return;
        }
        res.writeHead(answer.status, { 'content-type': 'text/plain' }).end(answer.body ?? '');
      };
      if (fake.delayMs > 0) setTimeout(send, fake.delayMs);
      else send();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}
