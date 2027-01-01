// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import { ApiErrorSchema, envelopeViolations } from '@objectstack/spec/api';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { createChromiumDriver, type ChromiumDriver, type ChromiumLauncher } from './chromium-driver.js';
import type { PrintPlacementResolution } from './config.js';
import { currentCredentialUseClient, hashApiKey } from '@objectstack/core';
import { PRINT_RECORDS_ROUTE, pdfContentDisposition, registerPrintRoutes } from './print-routes.js';
import { PrintService, type IPrintService } from './print-service.js';

/**
 * The print door, `POST /api/v1/print/records`, driven through the handler it
 * mounts: the real platform resolver turns the request's bearer into an
 * execution context, and the real `PrintService` judges the print over
 * recording doubles of the data engine, the mint and the browser.
 *
 * A print answers the PDF itself as a download and writes nothing: the data
 * engine double carries every write verb as a trap, and none is ever called.
 * Each refusal is asserted by its envelope (`code` and `status`, ADR-0112),
 * and each one by what it did NOT start: no session minted, no page read.
 */

const PDF = Buffer.from('%PDF-1.4 door');
const PAGE = 'invoice_document';
const INVOICE = { app: 'sales', object: 'invoice', page: PAGE } as const;
const CONFIGURED: PrintPlacementResolution = {
  state: 'configured',
  resolved: { placement: 'local', target: '/staged/chromium', consoleUrl: 'http://127.0.0.1:3000/_console' },
};

/** The sessions the fake auth service knows, by bearer token. */
interface FakeSession {
  userId: string;
  organizationId?: string;
  impersonatedBy?: string | null;
  authGate?: { code: string; message: string };
}

const SESSIONS: Record<string, FakeSession> = {
  alice: { userId: 'usr_alice', organizationId: 'org_1' },
  impersonated: { userId: 'usr_alice', organizationId: 'org_1', impersonatedBy: 'usr_admin' },
  notImpersonated: { userId: 'usr_alice', organizationId: 'org_1', impersonatedBy: null },
  held: { userId: 'usr_alice', authGate: { code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' } },
};

/** `usr_alice`'s membership in the organization her sessions name. */
const MEMBERSHIPS = [{ id: 'mem_alice', user_id: 'usr_alice', organization_id: 'org_1', role: 'member' }];

/** Invoices and their owners: a caller reads only their own (row-level security, as the caller). */
const RECORDS: Record<string, { id: string; owner: string }> = {
  inv_alice: { id: 'inv_alice', owner: 'usr_alice' },
  inv_bob: { id: 'inv_bob', owner: 'usr_bob' },
};

interface DoorSetup {
  placement?: PrintPlacementResolution;
  page?: Record<string, unknown>;
  /** Hand the door this service instead of a real `PrintService`. */
  service?: IPrintService;
  /** Compose the real `PrintService` over this driver instead of the recording stand-in. */
  driver?: ChromiumDriver;
  /** Replace the tenancy-posture read the resolver awaits (a rejection fails the caller's resolution). */
  resolveTenancyPosture?: () => Promise<undefined>;
}

function door(setup: DoorSetup = {}) {
  const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
  const http = {
    get: vi.fn(),
    post: vi.fn((path: string, handler: (req: unknown, res: unknown) => Promise<void>) => handlers.set(`POST ${path}`, handler)),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    use: vi.fn(),
  };

  const sessionReads: unknown[] = [];
  const auth = {
    api: {
      getSession: vi.fn(async (input: { headers: Headers }) => {
        sessionReads.push(input);
        const bearer = input.headers.get('authorization')?.replace(/^Bearer /, '');
        const s = bearer ? SESSIONS[bearer] : undefined;
        if (!s) return null;
        return {
          user: { id: s.userId, email: `${s.userId}@example.test`, ...(s.authGate ? { authGate: s.authGate } : {}) },
          session: {
            id: `ses_${bearer}`,
            userId: s.userId,
            activeOrganizationId: s.organizationId,
            ...(s.impersonatedBy !== undefined ? { impersonatedBy: s.impersonatedBy } : {}),
          },
        };
      }),
    },
  };

  // Every write verb the data engine has, as a trap: a print writes nothing.
  const writes = { insert: vi.fn(), update: vi.fn(), delete: vi.fn(), upsert: vi.fn() };
  const findOne = vi.fn(async (_object: string, query: { where: { id: string } }, opts: { context: ExecutionContext }) => {
    const row = RECORDS[query.where.id];
    return row && row.owner === opts.context.userId ? row : null;
  });
  const page = setup.page ?? { name: PAGE, type: 'record', object: 'invoice', isDefault: true, print: { paperSize: 'A4' } };
  const revoke = vi.fn(async () => undefined);
  const mint = vi.fn(async (_context: ExecutionContext) => ({
    token: 'minted-token',
    cookie: { name: 'os.session_token', value: 'minted-cookie', path: '/', httpOnly: true, secure: false },
    revoke,
  }));
  const renderPdf = vi.fn(async () => PDF);
  const real = new PrintService({
    placement: setup.placement ?? CONFIGURED,
    driver:
      (setup.placement ?? CONFIGURED).state === 'configured'
        ? (setup.driver ?? ({ placement: 'local', probe: async () => ({ version: 'stand-in' }), renderPdf } as unknown as ChromiumDriver))
        : null,
    getEngine: () =>
      ({
        findOne,
        ...writes,
        registry: {
          getItem: (_type: string, name: string) => (name === PAGE ? page : undefined),
          getObject: () => ({ name: 'invoice', enable: { files: true } }),
        },
      }) as never,
    getMinter: () => ({ mint }),
  });
  const service = setup.service ?? real;
  const printRecordToPdf = vi.spyOn(service, 'printRecordToPdf');

  registerPrintRoutes(http as never, {
    print: service,
    // The resolver's grant reads: this caller holds no position or permission
    // set, and holds a current membership in the organization its session
    // names — under every tenancy posture the claim is kept only while one
    // backs it (ADR-0093 D8.1, as amended).
    getEngine: () => ({
      find: async (object: string, q: any = {}) => {
        if (object !== 'sys_member') return [];
        const rows = MEMBERSHIPS.filter((row) => Object.entries(q?.where ?? {}).every(([k, v]) => {
          // Scalar equality only: a combinator is refused, never read as a field name.
          if (k.startsWith('$')) throw new Error(`membership double: ${k} is not implemented`);
          return (row as Record<string, unknown>)[k] === v;
        }));
        return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
      },
    }),
    getAuth: () => auth as never,
    resolveTenancyPosture: setup.resolveTenancyPosture ?? (async () => undefined),
  });

  async function call(
    opts: { bearer?: string; body?: unknown; query?: Record<string, string>; headers?: Record<string, string> } = {},
  ) {
    const handler = handlers.get(`POST ${PRINT_RECORDS_ROUTE}`);
    if (!handler) throw new Error('the door mounted no POST handler at its route');
    const answer: { status: number; body: any; bytes?: Uint8Array; headers: Record<string, string> } = {
      status: 0,
      body: undefined,
      headers: {},
    };
    const res = {
      status: (code: number) => {
        answer.status = code;
        return res;
      },
      json: (body: unknown) => {
        answer.body = body;
      },
      header: (name: string, value: string) => {
        answer.headers[name.toLowerCase()] = value;
        return res;
      },
      send: (bytes: Uint8Array) => {
        answer.bytes = bytes;
      },
    };
    await handler(
      {
        params: {},
        query: opts.query ?? {},
        body: opts.body,
        headers: { ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}), ...opts.headers },
        method: 'POST',
        path: PRINT_RECORDS_ROUTE,
      },
      res,
    );
    // A JSON answer is an envelope; a PDF answer is bytes and never both.
    if (answer.bytes === undefined) expect(envelopeViolations(answer.body), JSON.stringify(answer.body)).toEqual([]);
    else expect(answer.body).toBeUndefined();
    return answer;
  }

  return { call, real, ready: () => real.probe(), writes, mint, revoke, renderPdf, findOne, printRecordToPdf, auth, sessionReads };
}

type Door = ReturnType<typeof door>;

/** The refusal envelope's `code` and `status`, after checking the error parses as the declared `ApiError`. */
function envelope(answer: { status: number; body: any }): [unknown, number] {
  expect(answer.body?.success).toBe(false);
  expect(ApiErrorSchema.safeParse(answer.body.error).success, JSON.stringify(answer.body.error)).toBe(true);
  return [answer.body.error.code, answer.status];
}

/** Capture the server fault log (`console.error` / `console.warn`) for one call, and read what it was told. */
function quietFaultLog() {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  // Read before the restore: restoring a spy clears what it recorded.
  let errors = '';
  return {
    errors: () => errors,
    restore: () => {
      errors = JSON.stringify(error.mock.calls);
      error.mockRestore();
      warn.mockRestore();
    },
  };
}

/** Nothing written through the data engine. */
function expectNothingWritten(d: Door): void {
  for (const [verb, trap] of Object.entries(d.writes)) expect(trap, verb).not.toHaveBeenCalled();
}

/** Nothing minted, rendered or written, and the record never read. */
function expectNothingStarted(d: Door): void {
  expect(d.mint).not.toHaveBeenCalled();
  expect(d.renderPdf).not.toHaveBeenCalled();
  expect(d.findOne).not.toHaveBeenCalled();
  expectNothingWritten(d);
}

describe('the print door — mounted', () => {
  it('registers exactly one route: POST /api/v1/print/records', () => {
    const http = { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), use: vi.fn() };
    registerPrintRoutes(http as never, {} as never);
    expect(http.post.mock.calls.map((c) => c[0])).toEqual(['/api/v1/print/records']);
    for (const verb of ['get', 'put', 'patch', 'delete', 'use'] as const) expect(http[verb]).not.toHaveBeenCalled();
  });
});

describe('the print door — a print', () => {
  it('prints as the caller and answers 200 with the PDF itself as a download, writing nothing', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice' } });
    expect(answer.status).toBe(200);
    expect(answer.bytes).toBe(PDF);
    expect(answer.body, 'no JSON envelope names a stored file').toBeUndefined();
    expect(answer.headers).toEqual({
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${PAGE}-inv_alice.pdf"; filename*=UTF-8''${PAGE}-inv_alice.pdf`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    expectNothingWritten(d);
    expect(d.revoke).toHaveBeenCalledTimes(1);
  });

  it('a non-ASCII file name: an ASCII fallback, and the RFC 5987 form that keeps the name', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice', filename: '报价单 "Q1".pdf' } });
    expect(answer.status).toBe(200);
    expect(answer.headers['content-disposition']).toBe(
      `attachment; filename="___ _Q1_.pdf"; filename*=UTF-8''${encodeURIComponent('报价单 "Q1".pdf')}`,
    );
    expect(decodeURIComponent(answer.headers['content-disposition']!.split("UTF-8''")[1]!)).toBe('报价单 "Q1".pdf');
  });

  it('hands the service the request and the caller\'s own context, which reaches the mint unchanged', async () => {
    const d = door();
    await d.ready();
    await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice', filename: 'INV-1.pdf' } });
    expect(d.printRecordToPdf).toHaveBeenCalledTimes(1);
    const [request, context] = d.printRecordToPdf.mock.calls[0]!;
    expect(request).toEqual({ ...INVOICE, recordId: 'inv_alice', filename: 'INV-1.pdf' });
    expect(context).toMatchObject({ userId: 'usr_alice', tenantId: 'org_1', principalKind: 'human', isSystem: false });
    expect(d.mint.mock.calls[0]![0]).toBe(context);
  });

  it('reads the session once, through the resolver, and a session with no impersonation mark prints', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'notImpersonated', body: { ...INVOICE, recordId: 'inv_alice' } });
    expect(answer.status).toBe(200);
    expect(d.auth.api.getSession).toHaveBeenCalledTimes(1);
  });
});

describe('pdfContentDisposition — total over every name', () => {
  it('writes a lone UTF-16 surrogate as U+FFFD instead of throwing, and keeps a paired one', () => {
    const lone = pdfContentDisposition('Q\ud83d.pdf');
    expect(lone).toBe(`attachment; filename="Q_.pdf"; filename*=UTF-8''Q%EF%BF%BD.pdf`);
    const paired = pdfContentDisposition('Q\u{1F600}.pdf');
    expect(paired).toBe(`attachment; filename="Q__.pdf"; filename*=UTF-8''${encodeURIComponent('Q\u{1F600}.pdf')}`);
    expect(decodeURIComponent(paired.split("UTF-8''")[1]!)).toBe('Q\u{1F600}.pdf');
  });
});

describe('the print door — the refusals card ③ pins, relayed through the door', () => {
  it('a record the caller cannot read, asked for in Chinese: RECORD_NOT_FOUND / 404 with its userMessage in Chinese', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({
      bearer: 'alice',
      body: { ...INVOICE, recordId: 'inv_bob' },
      headers: { 'accept-language': 'zh-CN,zh;q=0.9' },
    });
    expect(envelope(answer)).toEqual(['RECORD_NOT_FOUND', 404]);
    expect(answer.body.error.userMessage).toBe(BUILTIN_OPERATION_MESSAGES['zh-CN']!.record_not_found);
  });

  it('no render driver configured: SERVICE_UNAVAILABLE / 503, reported, before anything is minted or read', async () => {
    const d = door({ placement: { state: 'unconfigured', reason: 'No print engine is configured. Set OS_PRINT_CHROMIUM_PATH.' } });
    const logged = quietFaultLog();
    const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice' } });
    logged.restore();
    expect(envelope(answer)).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(answer.body.error.message.length).toBeGreaterThan(0);
    expectNothingStarted(d);
  });

  it('a page that declares no `print`: VALIDATION_ERROR / 400', async () => {
    const d = door({ page: { name: PAGE, type: 'record', object: 'invoice', isDefault: true } });
    await d.ready();
    const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice' } });
    expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
    expectNothingStarted(d);
  });

  it('a file name holding a lone UTF-16 surrogate: VALIDATION_ERROR / 400, before anything is minted or rendered', async () => {
    const d = door();
    await d.ready();
    // JSON "\ud83d.pdf": a high surrogate with no low one after it, which no
    // download header can carry (encodeURIComponent throws on it).
    for (const filename of ['\ud83d.pdf', 'a\udc00.pdf']) {
      const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice', filename } });
      expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
      expect(answer.bytes, 'a refusal carries no PDF').toBeUndefined();
    }
    expectNothingStarted(d);
  });

  it('a caller who cannot read the record: RECORD_NOT_FOUND / 404, judged as the caller', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_bob' } });
    expect(envelope(answer)).toEqual(['RECORD_NOT_FOUND', 404]);
    expect(d.findOne).toHaveBeenCalledTimes(1);
    expect(d.mint).not.toHaveBeenCalled();
    expect(answer.bytes, 'a refusal carries no PDF').toBeUndefined();
    expectNothingWritten(d);
  });

  const declared: Array<[string, number]> = [
    ['PERMISSION_DENIED', 403],
    ['SERVICE_UNAVAILABLE', 503],
    ['RESOURCE_NOT_FOUND', 404],
    ['VALIDATION_ERROR', 400],
    ['RECORD_NOT_FOUND', 404],
    ['TIMEOUT', 504],
    ['INTERNAL_ERROR', 500],
  ];
  for (const [code, status] of declared) {
    it(`relays ${code} / ${status} with its code and status unchanged`, async () => {
      const text = `the service's own text for ${code}, naming /srv/secret/host-path`;
      const stub: IPrintService = {
        status: () => ({ state: 'ready', placement: 'local', version: 'stand-in' }),
        printRecordToPdf: async () => {
          throw Object.assign(new Error(text), { code, status });
        },
      };
      const d = door({ service: stub });
      const logged = quietFaultLog();
      const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice' } });
      logged.restore();
      expect(envelope(answer)).toEqual([code, status]);
      if (status < 500) {
        expect(answer.body.error.message).toBe(text);
      } else {
        expect(answer.body.error.message).not.toContain('/srv/secret');
        // The operator keeps the text: it is in the server fault log. A 503 is a
        // declared capability absence, reported once per route per process, so
        // only the other 5xx are asserted here.
        if (status !== 503) expect(logged.errors()).toContain('/srv/secret');
      }
    });
  }

  it('an undeclared throw is a fault: INTERNAL_ERROR / 500, its text withheld', async () => {
    const stub: IPrintService = {
      status: () => ({ state: 'ready', placement: 'local', version: 'stand-in' }),
      printRecordToPdf: async () => {
        throw new Error('ECONNRESET at /srv/secret/host-path');
      },
    };
    const d = door({ service: stub });
    const logged = quietFaultLog();
    const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice' } });
    logged.restore();
    expect(envelope(answer)).toEqual(['INTERNAL_ERROR', 500]);
    expect(answer.body.error.message).not.toContain('/srv/secret');
    expect(logged.errors()).toContain('/srv/secret');
  });
});

describe('the print door — a print browser lost after it answered, and found again', () => {
  /**
   * The real driver over a staged playwright launcher whose browser can be
   * taken away and given back: the remote endpoint refuses the connection,
   * the local executable no longer launches.
   */
  function stagedBrowser() {
    const engine = { up: true };
    const page = {
      goto: async () => undefined,
      on: () => undefined,
      waitForFunction: async () => undefined,
      evaluate: async () => true,
      pdf: async () => PDF,
    };
    const browser = {
      version: () => '141.0.0.0',
      newContext: async () => ({ addCookies: async () => undefined, newPage: async () => page, close: async () => undefined }),
      close: async () => undefined,
    };
    const down = (what: string) => new Error(`${what}: connect ECONNREFUSED 10.0.0.7:9222`);
    const launcher = {
      launchServer: async () => {
        if (!engine.up) throw new Error('browserType.launchServer: Failed to launch: spawn /staged/chromium ENOENT');
        return { wsEndpoint: () => 'ws://127.0.0.1:40001/x', close: async () => undefined, kill: async () => undefined };
      },
      connect: async () => browser,
      connectOverCDP: async () => {
        if (!engine.up) throw down('browserType.connectOverCDP');
        return browser;
      },
    } as unknown as ChromiumLauncher;
    return { engine, launcher: async () => launcher };
  }

  const ENDPOINT_SECRET = 'endpoint-secret-4410';
  const TOKEN = 'bearer-token-0c3e-do-not-echo';
  const PLACEMENTS: Array<[string, PrintPlacementResolution]> = [
    ['local', CONFIGURED],
    [
      'remote',
      {
        state: 'configured',
        resolved: {
          placement: 'remote',
          target: `wss://browser.example.com/devtools?key=${ENDPOINT_SECRET}`,
          consoleUrl: 'http://127.0.0.1:3000/_console',
          token: TOKEN,
        },
      },
    ],
  ];

  for (const [label, placement] of PLACEMENTS) {
    it(`${label}: ready → browser gone → 503 print_engine_unavailable and status unavailable → browser back → 200 and ready`, async () => {
      const staged = stagedBrowser();
      if (placement.state !== 'configured') throw new Error('unreachable');
      const driver = createChromiumDriver(placement.resolved, staged.launcher, { closeGraceMs: 50 });
      const d = door({ placement, driver });
      expect((await d.ready()).state).toBe('ready');
      const body = { ...INVOICE, recordId: 'inv_alice' };

      staged.engine.up = false;
      const logged = quietFaultLog();
      const lost = await d.call({ bearer: 'alice', body });
      logged.restore();
      expect(envelope(lost)).toEqual(['SERVICE_UNAVAILABLE', 503]);
      // The console's browser-print fallback reads this answer: the engine-unavailable sentence.
      expect(lost.body.error.message).toBe(BUILTIN_OPERATION_MESSAGES.en.print_engine_unavailable);
      expect(d.revoke).toHaveBeenCalledTimes(1);
      const status = d.real.status();
      expect(status.state).toBe('unavailable');
      for (const text of [status.reason ?? '', JSON.stringify(lost.body), logged.errors()]) {
        expect(text).not.toContain(ENDPOINT_SECRET);
        expect(text).not.toContain(TOKEN);
      }

      staged.engine.up = true;
      const back = await d.call({ bearer: 'alice', body });
      expect(back.status).toBe(200);
      expect(back.bytes).toEqual(PDF);
      expect(d.real.status().state).toBe('ready');
    });
  }

  it('a failure after the browser opened still answers 500 print_failed, and the engine stays ready', async () => {
    const staged = stagedBrowser();
    const failing = async () => {
      const l = await staged.launcher();
      return {
        ...l,
        connect: async () => ({
          version: () => '141.0.0.0',
          newContext: async () => ({
            addCookies: async () => undefined,
            newPage: async () => ({
              goto: async () => {
                throw new Error('net::ERR_ABORTED loading the console');
              },
            }),
            close: async () => undefined,
          }),
          close: async () => undefined,
        }),
      } as unknown as ChromiumLauncher;
    };
    if (CONFIGURED.state !== 'configured') throw new Error('unreachable');
    const d = door({ driver: createChromiumDriver(CONFIGURED.resolved, failing, { closeGraceMs: 50 }) });
    await d.ready();
    const logged = quietFaultLog();
    const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice' } });
    logged.restore();
    expect(envelope(answer)).toEqual(['INTERNAL_ERROR', 500]);
    expect(answer.body.error.message).toBe(BUILTIN_OPERATION_MESSAGES.en.print_failed);
    expect(d.real.status().state).toBe('ready');
  });
});

describe("the print door — its own 5xx sentences, in the request's language", () => {
  /** A service whose print throws `error`: a declared 504, an undeclared fault. */
  function throwing(error: unknown): IPrintService {
    return {
      status: () => ({ state: 'ready', placement: 'local', version: 'stand-in' }),
      printRecordToPdf: async () => {
        throw error;
      },
    };
  }

  /** The door's failures, each with the door setup that produces it and the catalog key it answers. */
  const FAILURES: Array<{ name: string; code: string; status: number; key: string; setup: () => DoorSetup }> = [
    {
      // The deployment never set an engine up: the print service is on the
      // always-on slate, so this is every deployment that does not print.
      name: 'no print engine configured',
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      key: 'print_engine_unconfigured',
      setup: () => ({ placement: { state: 'unconfigured', reason: 'No print engine is configured. Set OS_PRINT_CHROMIUM_PATH.' } }),
    },
    {
      name: 'an engine set up and not ready',
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      key: 'print_engine_unavailable',
      setup: () => ({
        placement: { state: 'misconfigured', placement: null, reason: 'Both placements are set at /srv/secret.' },
      }),
    },
    {
      name: 'the render ran past its time',
      code: 'TIMEOUT',
      status: 504,
      key: 'print_timed_out',
      setup: () => ({ service: throwing(Object.assign(new Error('render timed out at /srv/secret'), { code: 'TIMEOUT', status: 504 })) }),
    },
    {
      name: 'an undeclared fault',
      code: 'INTERNAL_ERROR',
      status: 500,
      key: 'print_failed',
      setup: () => ({ service: throwing(new Error('ECONNRESET at /srv/secret')) }),
    },
  ];

  async function printAs(setup: DoorSetup, headers?: Record<string, string>) {
    const d = door(setup);
    const logged = quietFaultLog();
    const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice' }, headers });
    logged.restore();
    return answer;
  }

  for (const failure of FAILURES) {
    it(`${failure.name}: ${failure.code} / ${failure.status} under accept-language zh-CN answers the zh-CN sentence`, async () => {
      const answer = await printAs(failure.setup(), { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' });
      expect(envelope(answer)).toEqual([failure.code, failure.status]);
      expect(answer.body.error.message).toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'][failure.key]);
      expect(answer.body.error.message).not.toBe(BUILTIN_OPERATION_MESSAGES.en[failure.key]);
      expect(JSON.stringify(answer.body)).not.toContain('/srv/secret');
    });

    it(`${failure.name}: the control — an English or absent accept-language keeps the English sentence`, async () => {
      const english = BUILTIN_OPERATION_MESSAGES.en[failure.key];
      for (const headers of [{ 'accept-language': 'en-US,en;q=0.9' }, undefined]) {
        const answer = await printAs(failure.setup(), headers);
        expect(envelope(answer)).toEqual([failure.code, failure.status]);
        expect(answer.body.error.message, JSON.stringify(headers)).toBe(english);
      }
    });
  }

  it('the English sentences are the ones the door answered before they were localized', () => {
    expect(FAILURES.slice(1).map((f) => BUILTIN_OPERATION_MESSAGES.en[f.key])).toEqual([
      'Records cannot be printed to a file right now: the print engine is not ready. The server log records why.',
      'The record could not be printed to a file in the time a print is allowed.',
      'The record could not be printed to a file because of an error on the server.',
    ]);
  });

  it('a base language reaches its regional catalog (ja → ja-JP); a language the catalog lacks answers English', async () => {
    const unavailable = FAILURES.find((f) => f.key === 'print_engine_unavailable');
    const ja = await printAs(unavailable!.setup(), { 'accept-language': 'ja' });
    expect(ja.body.error.message).toBe(BUILTIN_OPERATION_MESSAGES['ja-JP'].print_engine_unavailable);
    const italian = await printAs(unavailable!.setup(), { 'accept-language': 'it-IT' });
    expect(italian.body.error.message).toBe(BUILTIN_OPERATION_MESSAGES.en.print_engine_unavailable);
  });

  it('a caller the door cannot resolve: INTERNAL_ERROR / 500 in the request\'s language, the cause in the fault log only', async () => {
    const setup: DoorSetup = {
      resolveTenancyPosture: async () => {
        throw new Error('posture read failed at /srv/secret');
      },
    };
    const zh = await printAs(setup, { 'accept-language': 'zh-CN' });
    expect(envelope(zh)).toEqual(['INTERNAL_ERROR', 500]);
    expect(zh.body.error.message).toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].print_caller_unresolved);
    expect(JSON.stringify(zh.body)).not.toContain('/srv/secret');
    const absent = await printAs(setup);
    expect(absent.body.error.message).toBe('The caller of this print could not be resolved.');
    expect(JSON.stringify(absent.body)).not.toContain('/srv/secret');
  });

  it('a 4xx refusal keeps its producer\'s own text whatever the request\'s language', async () => {
    const text = 'the service\'s own refusal text';
    const answer = await printAs(
      { service: throwing(Object.assign(new Error(text), { code: 'VALIDATION_ERROR', status: 400 })) },
      { 'accept-language': 'zh-CN' },
    );
    expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
    expect(answer.body.error.message).toBe(text);
  });
});

describe('the print door — its own refusals, before the service is asked', () => {
  it('an impersonation session: PERMISSION_DENIED / 403, saying so, before anything is minted or read', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'impersonated', body: { ...INVOICE, recordId: 'inv_alice' } });
    expect(envelope(answer)).toEqual(['PERMISSION_DENIED', 403]);
    expect(answer.body.error.message).toMatch(/impersonation/);
    expect(d.printRecordToPdf).not.toHaveBeenCalled();
    expectNothingStarted(d);
  });

  it('an anonymous request: UNAUTHENTICATED / 401, and the service is never asked', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ body: { ...INVOICE, recordId: 'inv_alice' } });
    expect(envelope(answer)).toEqual(['UNAUTHENTICATED', 401]);
    expect(d.printRecordToPdf).not.toHaveBeenCalled();
    expectNothingStarted(d);
  });

  it('a sign-in held by an authentication policy: 403 with the policy\'s own code', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'held', body: { ...INVOICE, recordId: 'inv_alice' } });
    expect(envelope(answer)).toEqual(['PASSWORD_EXPIRED', 403]);
    expect(d.printRecordToPdf).not.toHaveBeenCalled();
  });

  it('a body field outside the request\'s closed set: VALIDATION_ERROR / 400, never ignored', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'alice', body: { ...INVOICE, recordId: 'inv_alice', fileName: 'INV-1.pdf' } });
    expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
    expect(answer.body.error.message).toContain('fileName');
    expect(d.printRecordToPdf).not.toHaveBeenCalled();
  });

  it('a body that is not an object: VALIDATION_ERROR / 400', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'alice', body: ['inv_alice'] });
    expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
    expect(d.printRecordToPdf).not.toHaveBeenCalled();
  });

  it('a query parameter: VALIDATION_ERROR / 400 — the door reads none', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'alice', query: { recordId: 'inv_alice' }, body: { ...INVOICE, recordId: 'inv_alice' } });
    expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
    expect(d.printRecordToPdf).not.toHaveBeenCalled();
  });

  it('a missing field reaches the service, which refuses it: VALIDATION_ERROR / 400', async () => {
    const d = door();
    await d.ready();
    const answer = await d.call({ bearer: 'alice', body: { app: 'sales', object: 'invoice', page: PAGE } });
    expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
    expect(d.mint).not.toHaveBeenCalled();
  });
});

/** [#31898] A data engine that knows one API key, and records the client facts its use stamp runs with. */
function keyEngine31898(key: string, owner: string, stamps: unknown[]) {
  const keyHash = hashApiKey(key);
  return {
    find: async (object: string, q: any = {}) =>
      object === 'sys_api_key' && q?.where?.key === keyHash
        ? [{ id: 'key_31898', key: keyHash, user_id: owner, revoked: false, scopes: '[]', expires_at: '2999-01-01T00:00:00Z' }]
        : object === 'sys_user' && (q?.where?.id === owner || q?.where?.id?.$in?.includes?.(owner))
          ? [{ id: owner }]
          : [],
    findOne: async () => null,
    update: async () => {
      stamps.push(currentCredentialUseClient() ?? null);
      return {};
    },
  };
}

/** [#31898] The auth service's trust rule, recording what each door handed it. */
function trustRule31898(handed: Array<{ headers?: Record<string, unknown>; remoteAddress?: string }>) {
  return (transport: { headers?: Record<string, unknown>; remoteAddress?: string }) => {
    handed.push(transport);
    return '203.0.113.7';
  };
}

const REQUEST_31898 = {
  headers: { 'user-agent': 'ci-agent/3.1', 'x-forwarded-for': '198.51.100.9' },
  remoteAddress: '10.0.0.5',
};

/**
 * [#31898] The door hands where the request came from to the key's use stamp:
 * the transport's peer and the headers go to the auth service's trust rule, and
 * the address it establishes is what the `credential_use` row records, with the
 * user agent. The door reads no forwarded header itself.
 */
describe('[#31898] the print door hands its client facts to the key\'s use stamp', () => {
  it('the stamp runs with the address the trust rule established from the peer, and the user agent', async () => {
    const stamps: unknown[] = [];
    const handed: Array<{ headers?: Record<string, unknown>; remoteAddress?: string }> = [];
    const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
    const http = {
      post: (path: string, handler: (req: unknown, res: unknown) => Promise<void>) => handlers.set(path, handler),
      get: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), use: vi.fn(),
    };
    const KEY_31898 = 'osk_print_31898';
    registerPrintRoutes(http as never, {
      // What the print answers is not this pin's question: the caller is resolved before it is asked.
      print: { printRecordToPdf: async () => ({ pdf: new Uint8Array(), size: 0, filename: 'f.pdf', contentType: 'application/pdf' }) } as never,
      getEngine: () => keyEngine31898(KEY_31898, 'u_key_31898', stamps),
      getAuth: () => ({ api: { getSession: async () => null }, resolveClientAddress: trustRule31898(handed) }) as never,
      resolveTenancyPosture: async () => undefined,
    });
    const res = { status: () => res, json: () => undefined, header: () => res, send: () => undefined };
    await handlers.get(PRINT_RECORDS_ROUTE)!(
      {
        params: {},
        query: {},
        body: {},
        headers: { ...REQUEST_31898.headers, 'x-api-key': KEY_31898 },
        remoteAddress: REQUEST_31898.remoteAddress,
        method: 'POST',
        path: PRINT_RECORDS_ROUTE,
      },
      res,
    );
    expect(handed).toHaveLength(1);
    expect(handed[0].remoteAddress).toBe('10.0.0.5');
    expect(handed[0].headers?.['x-forwarded-for'], 'handed over raw: the auth service decides whether it counts').toBe('198.51.100.9');
    expect(stamps).toEqual([{ ipAddress: '203.0.113.7', userAgent: 'ci-agent/3.1' }]);
  });
});
