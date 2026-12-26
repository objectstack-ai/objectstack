// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SESSION_MAX_TTL_SECONDS } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { PrintEngineUnreachableError, type ChromiumDriver } from './chromium-driver.js';
import type { PrintPlacementResolution } from './config.js';
import type { PrincipalSessionMinter, PrintSession } from './principal-session.js';
import { principalSessionMinterOf } from './principal-session.js';
import {
  PRINT_FILENAME_MAX_CHARS,
  PRINT_RENDER_TIMEOUT_MS,
  PRINT_SESSION_TTL_SECONDS,
  PrintService,
  type PrintRecordRequest,
} from './print-service.js';

/** A refusal as a gate or a collaborator throws it: `code` and `status` on an `Error`. */
function refusalError(code: string, status: number, message: string): Error & { code: string; status: number } {
  return Object.assign(new Error(message), { code, status });
}

const CONSOLE = 'http://127.0.0.1:3000/_console';
const COOKIE_VALUE = 'minted-cookie-value.signature';
const TOKEN = 'minted-bearer-token';
const PDF = Buffer.from('%PDF-1.4 fake');

const USER: ExecutionContext = { userId: 'usr_alice', tenantId: 'org_1', principalKind: 'human' } as ExecutionContext;
const REQUEST: PrintRecordRequest = { app: 'showcase', object: 'invoice', recordId: 'inv_1', page: 'invoice_print' };

const PRINT_PAGE = {
  name: 'invoice_print',
  type: 'record',
  object: 'invoice',
  isDefault: true,
  print: { paperSize: 'A4' },
};

interface Harness {
  service: PrintService;
  driver: { probe: ReturnType<typeof vi.fn>; renderPdf: ReturnType<typeof vi.fn> };
  mint: ReturnType<typeof vi.fn>;
  revoke: ReturnType<typeof vi.fn>;
  findOne: ReturnType<typeof vi.fn>;
  metadataGet: ReturnType<typeof vi.fn>;
  loggerError: ReturnType<typeof vi.fn>;
}

interface Setup {
  placement?: PrintPlacementResolution;
  page?: unknown;
  object?: unknown;
  record?: unknown;
  readError?: unknown;
  probeError?: Error;
  renderError?: unknown;
  noMint?: boolean;
  /** `false`: the host skips the start-up probe, so nothing has contacted the engine yet. */
  probeAtStart?: boolean;
  revokeError?: Error;
  /** When given, every member the service reads off the engine or its registry is pushed here, by name. */
  touched?: string[];
}

const configured: PrintPlacementResolution = {
  state: 'configured',
  resolved: { placement: 'local', target: '/usr/bin/chromium', consoleUrl: CONSOLE },
};

async function harness(setup: Setup = {}): Promise<Harness> {
  const placement = setup.placement ?? configured;
  const revoke = vi.fn(async () => {
    if (setup.revokeError) throw setup.revokeError;
  });
  const loggerError = vi.fn();
  const session: PrintSession = {
    token: TOKEN,
    cookie: { name: 'os.session_token', value: COOKIE_VALUE, path: '/', httpOnly: true, secure: false, sameSite: 'lax' },
    revoke,
  };
  const mint = vi.fn(async () => session);
  const driver = {
    placement: 'local' as const,
    probe: vi.fn(async () => {
      if (setup.probeError) throw setup.probeError;
      return { version: '141.0.7390.37' };
    }),
    renderPdf: vi.fn(async () => {
      if (setup.renderError) throw setup.renderError;
      return PDF;
    }),
  };
  const findOne = vi.fn(async () => {
    if (setup.readError) throw setup.readError;
    return 'record' in setup ? setup.record : { id: 'inv_1' };
  });
  const metadataGet = vi.fn((_type: string, name: string) =>
    'page' in setup ? setup.page : name === PRINT_PAGE.name ? PRINT_PAGE : undefined,
  );
  const minter: PrincipalSessionMinter = { mint };
  const service = new PrintService({
    placement,
    ...(setup.probeAtStart === undefined ? {} : { probeAtStart: setup.probeAtStart }),
    driver: placement.state === 'configured' ? (driver as ChromiumDriver) : null,
    getEngine: () => {
      const registry = {
        getItem: metadataGet,
        getObject: () => ('object' in setup ? setup.object : { name: 'invoice', enable: { files: true } }),
      };
      const engine = { findOne, registry };
      const touched = setup.touched;
      if (!touched) return engine as never;
      // Every member read is recorded, by its path, so a test can say which
      // verbs the service asked of the engine.
      const recorded = <T extends object>(target: T, prefix: string): T =>
        new Proxy(target, {
          get(obj, key, receiver) {
            if (typeof key === 'string') touched.push(`${prefix}${key}`);
            const value = Reflect.get(obj, key, receiver);
            return key === 'registry' ? recorded(value as object, 'registry.') : value;
          },
        });
      return recorded(engine, '') as never;
    },
    getMinter: () => (setup.noMint ? undefined : minter),
    logger: { error: loggerError },
  });
  if (setup.probeAtStart !== false) await service.probe();
  return { service, driver, mint, revoke, findOne, metadataGet, loggerError };
}

/** The refusal's ADR-0112 envelope: `code` and `status`. */
async function refusalOf(p: Promise<unknown>): Promise<{ code: unknown; status: unknown; message: string }> {
  try {
    await p;
  } catch (err) {
    const e = err as { code?: unknown; status?: unknown; message: string };
    return { code: e.code, status: e.status, message: e.message };
  }
  throw new Error('expected a refusal, the call resolved');
}

/** Nothing was minted or rendered. */
function expectNothingStarted(h: Harness): void {
  expect(h.mint).not.toHaveBeenCalled();
  expect(h.driver.renderPdf).not.toHaveBeenCalled();
}

describe('PrintService — the principal (step ①)', () => {
  const cases: Array<[string, unknown]> = [
    ['no context', undefined],
    ['the system context', { isSystem: true, userId: 'usr_alice' }],
    ['a context with no user', { tenantId: 'org_1' }],
    ['an agent principal', { userId: 'usr_alice', principalKind: 'agent' }],
    ['a service principal', { userId: 'usr_alice', principalKind: 'service' }],
    ['a guest principal', { userId: 'usr_alice', principalKind: 'guest' }],
    ['a system principal kind', { userId: 'usr_alice', principalKind: 'system' }],
    ['a user held by an authentication policy', { userId: 'usr_alice', authGate: { code: 'MFA_REQUIRED', message: 'enroll' } }],
  ];
  for (const [label, context] of cases) {
    it(`refuses ${label}: PERMISSION_DENIED / 403, before anything is minted or launched`, async () => {
      const h = await harness();
      const r = await refusalOf(h.service.printRecordToPdf(REQUEST, context as ExecutionContext));
      expect([r.code, r.status]).toEqual(['PERMISSION_DENIED', 403]);
      expectNothingStarted(h);
      expect(h.findOne).not.toHaveBeenCalled();
    });
  }

  it('a principal refusal wins over an absent engine (the ruled order)', async () => {
    const h = await harness({ placement: { state: 'unconfigured', reason: 'none' } });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, { isSystem: true } as ExecutionContext));
    expect([r.code, r.status]).toEqual(['PERMISSION_DENIED', 403]);
  });
});

describe('PrintService — the engine (step ②)', () => {
  it('no placement configured: SERVICE_UNAVAILABLE / 503 naming the reason; the page is never read', async () => {
    const h = await harness({ placement: { state: 'unconfigured', reason: 'Set OS_PRINT_CHROMIUM_PATH.' } });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(r.message).toContain('OS_PRINT_CHROMIUM_PATH');
    expect(h.metadataGet).not.toHaveBeenCalled();
    expectNothingStarted(h);
  });

  it('a misconfigured placement: SERVICE_UNAVAILABLE / 503', async () => {
    const h = await harness({ placement: { state: 'misconfigured', placement: 'remote', reason: 'bad endpoint' } });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expectNothingStarted(h);
  });

  it('an unreachable engine is probed once more per call, then refused 503', async () => {
    const h = await harness({ probeError: new Error('connect ECONNREFUSED') });
    expect(h.service.status()).toMatchObject({ state: 'unavailable', placement: 'local' });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(h.driver.probe).toHaveBeenCalledTimes(2);
    expectNothingStarted(h);
  });

  it('a probe failure that quotes the remote token or endpoint never reaches status() or the refusal', async () => {
    const bearer = 'bearer-token-4e8b-do-not-echo';
    const endpoint = 'wss://api.example.com/devtools/browser?key=endpoint-secret-31c';
    const h = await harness({
      placement: {
        state: 'configured',
        resolved: { placement: 'remote', target: endpoint, consoleUrl: CONSOLE, token: bearer },
      },
      probeError: new Error(`401 Unauthorized: Bearer ${bearer} at ${endpoint}`),
    });
    const status = h.service.status();
    expect(status.state).toBe('unavailable');
    expect(status.reason).toContain('[redacted]');
    expect(status.reason).not.toContain(bearer);
    expect(status.reason).not.toContain('endpoint-secret-31c');
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(r.message).not.toContain(bearer);
    expect(r.message).not.toContain('endpoint-secret-31c');
  });

  it('a path-less remote endpoint with no token keeps its host in status() and the refusal (the endpoint IS its scheme and host)', async () => {
    const endpoint = 'ws://chrome:9222';
    const h = await harness({
      placement: { state: 'configured', resolved: { placement: 'remote', target: endpoint, consoleUrl: CONSOLE } },
      probeError: new Error(`Chromium could not be reached at the remote endpoint ${endpoint}: connect ECONNREFUSED`),
    });
    const status = h.service.status();
    expect(status.state).toBe('unavailable');
    expect(status.reason).toContain('the remote endpoint ws://chrome:9222');
    expect(status.reason).not.toContain('[redacted]');
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(r.message).toContain('ws://chrome:9222');
  });

  it('a path-less remote endpoint with a token keeps its host, and the token never appears', async () => {
    const bearer = 'bearer-token-9a1c-do-not-echo';
    const endpoint = 'wss://browser.example.com';
    const h = await harness({
      placement: {
        state: 'configured',
        resolved: { placement: 'remote', target: endpoint, consoleUrl: CONSOLE, token: bearer },
      },
      probeError: new Error(`Chromium could not be reached at the remote endpoint ${endpoint}: 401 Bearer ${bearer}`),
    });
    const status = h.service.status();
    expect(status.reason).toContain('the remote endpoint wss://browser.example.com');
    expect(status.reason).not.toContain(bearer);
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(r.message).toContain('wss://browser.example.com');
    expect(r.message).not.toContain(bearer);
  });

  it('an unreachable engine is re-probed only AFTER step 4: an unknown page is refused 404 with no browser started', async () => {
    const h = await harness({ probeError: new Error('connect ECONNREFUSED'), page: undefined });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['RESOURCE_NOT_FOUND', 404]);
    expect(h.driver.probe).toHaveBeenCalledTimes(1); // the boot probe alone
    expectNothingStarted(h);
  });

  it('an unreachable engine is re-probed only AFTER step 4: an unreadable record wins with no browser started', async () => {
    const h = await harness({ probeError: new Error('connect ECONNREFUSED'), record: null });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['RECORD_NOT_FOUND', 404]);
    expect(h.driver.probe).toHaveBeenCalledTimes(1);
    expectNothingStarted(h);
  });

  it('an engine that answers its re-probe after step 4 serves the print', async () => {
    const h = await harness({ probeError: new Error('connect ECONNREFUSED') });
    h.driver.probe.mockResolvedValueOnce({ version: '141.0.7390.37' });
    const out = await h.service.printRecordToPdf(REQUEST, USER);
    expect(out.pdf).toBe(PDF);
    expect(h.driver.probe).toHaveBeenCalledTimes(2);
    const order = (fn: ReturnType<typeof vi.fn>): number => fn.mock.invocationCallOrder[fn.mock.invocationCallOrder.length - 1]!;
    expect(order(h.findOne)).toBeLessThan(order(h.driver.probe));
    expect(order(h.driver.probe)).toBeLessThan(order(h.mint));
  });

  it('no principal-session mint on the auth service: unavailable, 503, and status says why', async () => {
    const h = await harness({ noMint: true });
    expect(h.service.status()).toMatchObject({ state: 'unavailable', version: '141.0.7390.37' });
    expect(h.service.status().reason).toContain('mintPrincipalSession');
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expectNothingStarted(h);
  });


  it('a ready engine reports its placement and version', async () => {
    const h = await harness();
    expect(h.service.status()).toEqual({ state: 'ready', placement: 'local', version: '141.0.7390.37' });
  });
});

describe('PrintService — an engine lost after it answered', () => {
  const lost = (message = 'Chromium could not be reached at the local executable /usr/bin/chromium: spawn ENOENT') =>
    new PrintEngineUnreachableError(message);

  it('a render whose browser cannot be opened: SERVICE_UNAVAILABLE / 503, status unavailable, and the session still revoked', async () => {
    const h = await harness();
    expect(h.service.status().state).toBe('ready');
    h.driver.renderPdf.mockRejectedValueOnce(lost());
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(h.revoke).toHaveBeenCalledTimes(1);
    expect(h.service.status()).toMatchObject({ state: 'unavailable', placement: 'local' });
    expect(h.service.status().reason).toContain('spawn ENOENT');
  });

  it('the next print re-probes after step 4: still down answers 503 with nothing minted; back up prints and reads ready', async () => {
    const h = await harness();
    h.driver.renderPdf.mockRejectedValueOnce(lost());
    await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect(h.mint).toHaveBeenCalledTimes(1);

    h.driver.probe.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const still = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([still.code, still.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(h.mint).toHaveBeenCalledTimes(1);
    expect(h.driver.probe).toHaveBeenCalledTimes(2);

    const out = await h.service.printRecordToPdf(REQUEST, USER);
    expect(out.pdf).toBe(PDF);
    expect(h.driver.probe).toHaveBeenCalledTimes(3);
    expect(h.service.status()).toEqual({ state: 'ready', placement: 'local', version: '141.0.7390.37' });
  });

  it('a lost remote engine whose error quotes the endpoint or token: neither reaches status() or the refusal', async () => {
    const bearer = 'bearer-token-77aa-do-not-echo';
    const endpoint = 'wss://api.example.com/devtools/browser?key=endpoint-secret-5d0';
    const h = await harness({
      placement: { state: 'configured', resolved: { placement: 'remote', target: endpoint, consoleUrl: CONSOLE, token: bearer } },
    });
    h.driver.renderPdf.mockRejectedValueOnce(lost(`401 Unauthorized: Bearer ${bearer} at ${endpoint}`));
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    const status = h.service.status();
    expect(status.state).toBe('unavailable');
    expect(status.reason).toContain('[redacted]');
    for (const text of [status.reason, r.message]) {
      expect(text).not.toContain(bearer);
      expect(text).not.toContain('endpoint-secret-5d0');
    }
  });

  for (const [label, error] of [
    ['a failure after the browser opened', refusalError('INTERNAL_ERROR', 500, 'The print engine failed: net::ERR_ABORTED')],
    ['the render deadline', refusalError('TIMEOUT', 504, 'the print page did not finish rendering')],
  ] as const) {
    it(`${label} is the print's own: passed on unchanged, and the engine stays ready`, async () => {
      const h = await harness({ renderError: error });
      const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
      expect([r.code, r.status]).toEqual([error.code, error.status]);
      expect(h.revoke).toHaveBeenCalledTimes(1);
      expect(h.service.status().state).toBe('ready');
    });
  }
});

describe('PrintService — a host that skips the start-up probe', () => {
  const unreachable = () => new PrintEngineUnreachableError('Chromium could not be reached at the remote endpoint wss://b.example.com: 429');

  it('reads unprobed, and the first print opens the browser once: a render, no probe', async () => {
    const h = await harness({ probeAtStart: false });
    expect(h.service.status()).toMatchObject({ state: 'unprobed', placement: 'local' });
    const out = await h.service.printRecordToPdf(REQUEST, USER);
    expect(out.pdf).toBe(PDF);
    expect(h.driver.renderPdf).toHaveBeenCalledTimes(1);
    expect(h.driver.probe).not.toHaveBeenCalled();
    expect(h.revoke).toHaveBeenCalledTimes(1);
    expect(h.service.status()).toEqual({ state: 'ready', placement: 'local' });
  });

  it('every refusal still comes first: an unreadable record is 404 with nothing minted and no browser opened', async () => {
    const h = await harness({ probeAtStart: false, record: null });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['RECORD_NOT_FOUND', 404]);
    expect(h.driver.probe).not.toHaveBeenCalled();
    expectNothingStarted(h);
    expect(h.service.status().state).toBe('unprobed');
  });

  it('a first print whose browser cannot be opened: 503, session revoked, and a later print recovers', async () => {
    const h = await harness({ probeAtStart: false });
    h.driver.renderPdf.mockRejectedValueOnce(unreachable());
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(h.revoke).toHaveBeenCalledTimes(1);
    expect(h.service.status().state).toBe('unavailable');

    const out = await h.service.printRecordToPdf(REQUEST, USER);
    expect(out.pdf).toBe(PDF);
    expect(h.driver.probe).toHaveBeenCalledTimes(1); // the re-probe an engine that failed gets
    expect(h.service.status().state).toBe('ready');
  });

  it('a missing service is named before any print: unavailable, not unprobed', async () => {
    const h = await harness({ probeAtStart: false, noMint: true });
    expect(h.service.status()).toMatchObject({ state: 'unavailable' });
    expect(h.service.status().reason).toContain('mintPrincipalSession');
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expectNothingStarted(h);
  });
});

describe('PrintService — the page (step ③)', () => {
  it('a malformed request: VALIDATION_ERROR / 400', async () => {
    const h = await harness();
    for (const bad of [
      { ...REQUEST, app: '' },
      { ...REQUEST, recordId: 7 },
      { ...REQUEST, filename: '' },
      { ...REQUEST, filename: `${'n'.repeat(PRINT_FILENAME_MAX_CHARS)}.pdf` },
    ]) {
      const r = await refusalOf(h.service.printRecordToPdf(bad as PrintRecordRequest, USER));
      expect([r.code, r.status]).toEqual(['VALIDATION_ERROR', 400]);
    }
    expectNothingStarted(h);
  });

  it('a filename at the bound prints; one past it, or one holding a lone UTF-16 surrogate, is refused before anything starts', async () => {
    const atBound = `${'n'.repeat(PRINT_FILENAME_MAX_CHARS - 4)}.pdf`;
    expect(Array.from(atBound)).toHaveLength(PRINT_FILENAME_MAX_CHARS);
    const ok = await harness();
    expect((await ok.service.printRecordToPdf({ ...REQUEST, filename: atBound }, USER)).filename).toBe(atBound);
    // A paired surrogate (one astral character) is well-formed and prints: the
    // control for the lone-surrogate refusal below.
    const astral = await harness();
    expect((await astral.service.printRecordToPdf({ ...REQUEST, filename: 'Q\u{1F600}.pdf' }, USER)).filename).toBe('Q\u{1F600}.pdf');

    const h = await harness();
    for (const filename of [`n${atBound}`, '\ud83d.pdf', 'a\udc00.pdf']) {
      const r = await refusalOf(h.service.printRecordToPdf({ ...REQUEST, filename }, USER));
      expect([r.code, r.status]).toEqual(['VALIDATION_ERROR', 400]);
    }
    expectNothingStarted(h);
  });

  it('an `app` holding a lone UTF-16 surrogate: VALIDATION_ERROR / 400 at validation, before the record is read (objectstack#39179)', async () => {
    // A paired surrogate is well-formed: it prints, its URL segment encoded.
    const astral = await harness();
    await astral.service.printRecordToPdf({ ...REQUEST, app: 'sales\u{1F600}' }, USER);
    expect(astral.driver.renderPdf.mock.calls[0]![0].url).toContain(`/apps/${encodeURIComponent('sales\u{1F600}')}/`);

    const h = await harness();
    for (const app of ['sales\ud83d', '\udc00sales']) {
      const r = await refusalOf(h.service.printRecordToPdf({ ...REQUEST, app }, USER));
      expect([r.code, r.status]).toEqual(['VALIDATION_ERROR', 400]);
      expect(r.message).toContain("'app'");
    }
    expect(h.findOne).not.toHaveBeenCalled();
    expectNothingStarted(h);
  });

  it('an unknown page: RESOURCE_NOT_FOUND / 404, and the record is never read', async () => {
    const h = await harness({ page: undefined });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['RESOURCE_NOT_FOUND', 404]);
    expect(h.findOne).not.toHaveBeenCalled();
    expectNothingStarted(h);
  });

  const invalid: Array<[string, unknown]> = [
    ['a page of another object', { ...PRINT_PAGE, object: 'account' }],
    ['a page that does not declare print', { ...PRINT_PAGE, print: undefined }],
    ['a non-default page that does not declare print', { ...PRINT_PAGE, isDefault: undefined, print: undefined }],
    ['a default page that is not a record page', { ...PRINT_PAGE, type: 'home' }],
    ['a non-default print page that is not a record page', { ...PRINT_PAGE, type: 'app', isDefault: undefined }],
    // The console's named record-page route reads a record page by its `type`
    // exactly (`isRecordPageOf`), so a body that carries none is not one there.
    ['a page that carries no type', { ...PRINT_PAGE, type: undefined, isDefault: undefined }],
    ['a default page that carries no type', { ...PRINT_PAGE, type: undefined }],
  ];
  for (const [label, page] of invalid) {
    it(`${label}: VALIDATION_ERROR / 400, and the record is never read`, async () => {
      const h = await harness({ page });
      const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
      expect([r.code, r.status]).toEqual(['VALIDATION_ERROR', 400]);
      expect(h.findOne).not.toHaveBeenCalled();
      expectNothingStarted(h);
    });
  }
});

describe('PrintService — the record, read as the caller (step ④)', () => {
  it('reads the record with the caller’s own context, never a system one', async () => {
    const h = await harness();
    await h.service.printRecordToPdf(REQUEST, USER);
    expect(h.findOne).toHaveBeenCalledWith('invoice', { where: { id: 'inv_1' } }, { context: USER });
  });

  it('a record the caller cannot see: RECORD_NOT_FOUND / 404', async () => {
    const h = await harness({ record: null });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['RECORD_NOT_FOUND', 404]);
    expectNothingStarted(h);
  });

  it('a read refused 403 answers the same 404, so the answer discloses nothing', async () => {
    const h = await harness({ readError: refusalError('PERMISSION_DENIED', 403, 'no read on invoice') });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['RECORD_NOT_FOUND', 404]);
    expectNothingStarted(h);
  });

  it('a read that fails for another reason is not disguised', async () => {
    const h = await harness({ readError: refusalError('DATABASE_ERROR', 500, 'down') });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['DATABASE_ERROR', 500]);
    expectNothingStarted(h);
  });
});

describe('PrintService — read access is the whole permission; nothing is stored', () => {
  it('composes no file-attachments service and is ready without one', async () => {
    const h = await harness();
    expect(h.service.status()).toEqual({ state: 'ready', placement: 'local', version: '141.0.7390.37' });
  });

  it('an object that does not enable files prints: the files opt-in belongs to attachments, and a print makes none', async () => {
    const h = await harness({ object: { name: 'invoice', enable: {} } });
    const out = await h.service.printRecordToPdf(REQUEST, USER);
    expect(out.pdf).toBe(PDF);
  });

  it('a caller who can read the record prints it; edit access is never asked', async () => {
    // The harness's engine answers the caller's own read and offers nothing
    // else: no attach rule, no edit check, no write verb of any kind.
    const h = await harness();
    const out = await h.service.printRecordToPdf(REQUEST, USER);
    expect(out).toEqual({ pdf: PDF, size: PDF.byteLength, filename: 'invoice_print-inv_1.pdf', contentType: 'application/pdf' });
    expect(h.findOne).toHaveBeenCalledTimes(1);
  });

  it("the engine is asked for the caller's own read and the registry, and nothing else: no edit check, no write (objectstack#39179)", async () => {
    // The engine is the service's only door to data (`PrintServiceDeps`), so
    // an edit check or a write of any kind would read a member off it. Every
    // member read is recorded; the read itself carries the caller's own
    // context and a plain `where` on the id, with no permission option.
    const touched: string[] = [];
    const h = await harness({ touched });
    await h.service.printRecordToPdf(REQUEST, USER);
    expect(new Set(touched)).toEqual(new Set(['findOne', 'registry', 'registry.getItem', 'registry.getObject']));
    expect(touched.filter((k) => k === 'findOne')).toHaveLength(1);
    expect(h.findOne.mock.calls).toEqual([['invoice', { where: { id: 'inv_1' } }, { context: USER }]]);
    expect(h.findOne.mock.calls[0]![2].context).toBe(USER);
  });
});

describe('PrintService — mint, render, revoke', () => {
  it('mints for the caller with the TTL, renders the record URL with the cookie, and hands the PDF back', async () => {
    const h = await harness();
    const out = await h.service.printRecordToPdf(REQUEST, USER);
    expect(h.mint).toHaveBeenCalledWith(USER, PRINT_SESSION_TTL_SECONDS);
    // The request's own context, unchanged — the very object the caller passed, never one assembled.
    expect(h.mint.mock.calls[0]![0]).toBe(USER);
    expect(h.findOne.mock.calls[0]![2].context).toBe(USER);
    expect(PRINT_SESSION_TTL_SECONDS * 1000).toBeGreaterThan(PRINT_RENDER_TIMEOUT_MS);
    expect(PRINT_SESSION_TTL_SECONDS).toBeLessThanOrEqual(PRINCIPAL_SESSION_MAX_TTL_SECONDS);
    expect(h.driver.renderPdf).toHaveBeenCalledWith({
      url: `${CONSOLE}/apps/showcase/invoice/record/inv_1`,
      cookie: expect.objectContaining({ value: COOKIE_VALUE }),
      timeoutMs: PRINT_RENDER_TIMEOUT_MS,
    });
    expect(h.revoke).toHaveBeenCalledTimes(1);
    expect(out).toEqual({ pdf: PDF, size: PDF.byteLength, filename: 'invoice_print-inv_1.pdf', contentType: 'application/pdf' });
  });

  it('a print page that is not the default record page prints on the console’s named record-page route', async () => {
    const named = { ...PRINT_PAGE, name: 'invoice_document', isDefault: undefined };
    const h = await harness({ page: named });
    const out = await h.service.printRecordToPdf({ ...REQUEST, page: 'invoice_document' }, USER);
    expect(h.driver.renderPdf).toHaveBeenCalledWith({
      url: `${CONSOLE}/apps/showcase/invoice/record/inv_1/page/invoice_document`,
      cookie: expect.objectContaining({ value: COOKIE_VALUE }),
      timeoutMs: PRINT_RENDER_TIMEOUT_MS,
    });
    expect(out.filename).toBe('invoice_document-inv_1.pdf');
    expect(h.revoke).toHaveBeenCalledTimes(1);
  });

  it('the default record page keeps the plain record route; every segment of the named route is encoded', async () => {
    const h = await harness({ page: { ...PRINT_PAGE, name: 'doc/1', isDefault: false } });
    await h.service.printRecordToPdf({ ...REQUEST, recordId: 'inv 1', page: 'doc/1' }, USER);
    expect(h.driver.renderPdf.mock.calls[0]![0].url).toBe(`${CONSOLE}/apps/showcase/invoice/record/inv%201/page/doc%2F1`);
    const d = await harness();
    await d.service.printRecordToPdf(REQUEST, USER);
    expect(d.driver.renderPdf.mock.calls[0]![0].url).toBe(`${CONSOLE}/apps/showcase/invoice/record/inv_1`);
  });

  it('the mint happens only after every refusal check, and the revoke after the render', async () => {
    const h = await harness();
    await h.service.printRecordToPdf(REQUEST, USER);
    const order = (fn: ReturnType<typeof vi.fn>): number => fn.mock.invocationCallOrder[0]!;
    expect(order(h.findOne)).toBeLessThan(order(h.mint));
    expect(order(h.mint)).toBeLessThan(order(h.driver.renderPdf));
    expect(order(h.driver.renderPdf)).toBeLessThan(order(h.revoke));
  });

  it('a caller with no organization prints, under the filename the request names', async () => {
    const h = await harness();
    const out = await h.service.printRecordToPdf({ ...REQUEST, filename: 'copy.pdf' }, { userId: 'usr_alice' } as ExecutionContext);
    expect(out.filename).toBe('copy.pdf');
  });

  it('a failed render still revokes the session, and the failure is passed on unchanged', async () => {
    const h = await harness({ renderError: refusalError('TIMEOUT', 504, 'the print page did not load') });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['TIMEOUT', 504]);
    expect(h.revoke).toHaveBeenCalledTimes(1);
  });

  it('a revoke that fails after a rendered PDF: the caller still gets the PDF, and the failure is logged at error by fingerprint', async () => {
    const h = await harness({ revokeError: new Error(`session store down while revoking ${TOKEN}`) });
    const out = await h.service.printRecordToPdf(REQUEST, USER);
    expect(out.pdf).toBe(PDF);
    expect(h.revoke).toHaveBeenCalledTimes(1);
    expect(h.loggerError).toHaveBeenCalledTimes(1);
    const line = String(h.loggerError.mock.calls[0]![0]);
    expect(line).toMatch(/fingerprint [0-9a-f]{12}/);
    expect(line).toContain('usr_alice');
    expect(line).not.toContain(TOKEN);
    expect(line).not.toContain(COOKIE_VALUE);
  });

  it('a revoke that fails after a refused print: the original refusal wins, and the failure is logged the same way', async () => {
    const h = await harness({
      renderError: refusalError('TIMEOUT', 504, 'the print page did not load'),
      revokeError: new Error('session store down'),
    });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['TIMEOUT', 504]);
    expect(h.loggerError).toHaveBeenCalledTimes(1);
    expect(String(h.loggerError.mock.calls[0]![0])).not.toContain(TOKEN);
  });

  it('a mint refusal is passed on, and nothing is rendered', async () => {
    const h = await harness();
    h.mint.mockRejectedValueOnce(refusalError('PERMISSION_DENIED', 403, 'banned'));
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect([r.code, r.status]).toEqual(['PERMISSION_DENIED', 403]);
    expect(h.driver.renderPdf).not.toHaveBeenCalled();
    expect(h.revoke).not.toHaveBeenCalled();
  });

  it('the minted credential appears in no refusal message', async () => {
    const h = await harness({ renderError: refusalError('INTERNAL_ERROR', 500, 'engine crashed') });
    const r = await refusalOf(h.service.printRecordToPdf(REQUEST, USER));
    expect(r.message).not.toContain(COOKIE_VALUE);
    expect(r.message).not.toContain(TOKEN);
  });
});

describe('PrintService — the default file name (the record’s display name, ADR-0079)', () => {
  const INVOICE = {
    name: 'invoice',
    enable: { files: true },
    nameField: 'number',
    fields: { number: { type: 'text' }, total: { type: 'currency' } },
  };

  /** The name a print with no `filename` offers `record`'s PDF under, on an object `object`. */
  async function defaultName(record: Record<string, unknown>, object: unknown = INVOICE): Promise<string> {
    const h = await harness({ object, record: { id: 'inv_1', ...record } });
    const out = await h.service.printRecordToPdf(REQUEST, USER);
    return out.filename;
  }

  it('names the PDF from the record’s display name, read once, from the row the caller’s own read answered', async () => {
    const h = await harness({ object: INVOICE, record: { id: 'inv_1', number: 'INV-0001' } });
    const out = await h.service.printRecordToPdf(REQUEST, USER);
    expect(out.filename).toBe('INV-0001.pdf');
    expect(h.findOne).toHaveBeenCalledTimes(1);
    expect(h.findOne.mock.calls[0]![2].context).toBe(USER);
  });

  it('a derived title field names it too (no nameField: the name-ish field)', async () => {
    const object = { name: 'invoice', enable: { files: true }, fields: { total: { type: 'number' }, title: { type: 'text' } } };
    expect(await defaultName({ title: 'March retainer' }, object)).toBe('March retainer.pdf');
  });

  it('an explicit filename wins unchanged, display name or not', async () => {
    const h = await harness({ object: INVOICE, record: { id: 'inv_1', number: 'INV-0001' } });
    const out = await h.service.printRecordToPdf({ ...REQUEST, filename: 'a/b: raw.PDF' }, USER);
    expect(out.filename).toBe('a/b: raw.PDF');
  });

  for (const [label, record, object] of [
    ['the object has no title field', { id: 'inv_1' }, { name: 'invoice', enable: { files: true } }],
    ['the display value is empty', { number: '   ' }, INVOICE],
    ['the caller’s row carries no display value (field-level security left it out)', {}, INVOICE],
    ['the display value is not text or a number', { number: { first: 'x' } }, INVOICE],
    ['nothing is left once the name is made safe', { number: ' .. . ' }, INVOICE],
  ] as const) {
    it(`${label}: keeps <page>-<recordId>.pdf, never the Record # floor`, async () => {
      expect(await defaultName(record, object)).toBe('invoice_print-inv_1.pdf');
    });
  }

  it('a number display value is used as written', async () => {
    expect(await defaultName({ number: 1042 })).toBe('1042.pdf');
  });

  it('path and reserved characters become _, control characters and whitespace runs one space', async () => {
    expect(await defaultName({ number: 'Q/1\\2: "big"  <deal>?*|\u0007end\n' })).toBe('Q_1_2_ _big_ _deal____ end.pdf');
  });

  it('leading dots go (no hidden file, no ..), and a trailing .pdf is not doubled', async () => {
    expect(await defaultName({ number: '../..secret' })).toBe('_..secret.pdf');
    expect(await defaultName({ number: '...hidden' })).toBe('hidden.pdf');
    expect(await defaultName({ number: 'Quote 7.PDF' })).toBe('Quote 7.pdf');
  });

  it('a display value holding a lone UTF-16 surrogate keeps it as U+FFFD, so the download header can carry it', async () => {
    expect(await defaultName({ number: 'Q\ud83d-7' })).toBe('Q\uFFFD-7.pdf');
  });

  it('a long name is cut to 100 characters before .pdf, never inside a character', async () => {
    const name = await defaultName({ number: `${'a'.repeat(99)}\u{1F600}tail` });
    expect(name).toBe(`${'a'.repeat(99)}\u{1F600}.pdf`);
    expect(await defaultName({ number: `${'b'.repeat(99)}. more` })).toBe(`${'b'.repeat(99)}.pdf`);
    expect((await defaultName({ number: 'x'.repeat(400) })).length).toBe(104);
  });
});

describe('principalSessionMinterOf — the one read of the auth service’s mint', () => {
  it('absent auth, or an auth service without the member, has no mint', () => {
    expect(principalSessionMinterOf(undefined)).toBeUndefined();
    expect(principalSessionMinterOf({ verify: () => undefined } as never)).toBeUndefined();
  });

  it('calls the member on the auth service with the caller’s context and the TTL', async () => {
    const auth = {
      seen: [] as unknown[],
      async mintPrincipalSession(this: { seen: unknown[] }, ctx: unknown, opts: unknown) {
        this.seen.push(ctx, opts);
        return { token: 't', cookie: { name: 'n', value: 'v', path: '/', httpOnly: true, secure: true }, revoke: async () => {} };
      },
    };
    const minter = principalSessionMinterOf(auth as never)!;
    await minter.mint(USER, 60);
    expect(auth.seen).toEqual([USER, { ttlSeconds: 60 }]);
    expect(auth.seen[0]).toBe(USER);
  });
});
