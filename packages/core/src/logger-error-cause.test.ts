// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ObjectLogger` prints an error's `cause` chain.
 *
 * `logger.error(message, err)` used to record `{ message, stack }` of the
 * error alone, so a wrapper thrown with the original on `cause` logged
 * without its root cause — the 5xx fault line (`logServerFault`,
 * `@objectstack/types`) hands its injected logger exactly such a wrapper.
 * The record now carries `error.causes`, bounded, in the same shape the fault
 * log's console fallback prints; the parity block below pins the two copies
 * to one output.
 */

import { readFileSync } from 'node:fs';

import { describe, it, expect, vi, afterEach } from 'vitest';
import { faultCauseChain } from '@objectstack/types';

import { createLogger } from './logger.js';

const ROOT = 'SQLITE_IOERR: disk I/O error reading policy_revision.version';
const MID = 'driver read failed for policy_revision';
const OUTER = 'The related records of policy could not be read.';

const wrapped = () => new Error(OUTER, { cause: new Error(MID, { cause: new Error(ROOT) }) });

type ErrorRecord = { error?: { message: string; stack?: string; causes?: Array<{ message: string; stack?: string }> } };

/** One `error`-level record as the JSON format writes it to stderr. */
function recordOf(log: (logger: ReturnType<typeof createLogger>) => void): ErrorRecord {
    const chunks: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
        chunks.push(String(chunk));
        return true;
    }) as never);
    log(createLogger({ format: 'json', level: 'debug' }));
    const lines = chunks.join('').split('\n').filter(Boolean);
    expect(lines).toHaveLength(1);
    return JSON.parse(lines[0]) as ErrorRecord;
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('ObjectLogger — an error record carries the cause chain', () => {
    it('logs each cause\'s message and stack, outermost first', () => {
        const record = recordOf((logger) => logger.error('[5xx] 500 GET /api/v1/x — boom', wrapped(), { status: 500 }));
        expect(record.error?.message).toBe(OUTER);
        expect(record.error?.stack).toContain(OUTER);
        const causes = record.error?.causes ?? [];
        expect(causes).toHaveLength(2);
        expect(causes[0].message).toBe(`Error: ${MID}`);
        expect(causes[0].stack).toContain(MID);
        expect(causes[1].message).toBe(`Error: ${ROOT}`);
        expect(causes[1].stack).toContain(ROOT);
    });

    it('fatal renders it too', () => {
        const record = recordOf((logger) => logger.fatal('down', wrapped()));
        expect(record.error?.causes?.[1].message).toBe(`Error: ${ROOT}`);
    });

    it('CONTROL — an error with no cause carries no causes field', () => {
        const record = recordOf((logger) => logger.error('plain', new Error(OUTER)));
        expect(record.error).toBeDefined();
        expect(record.error).not.toHaveProperty('causes');
    });

    it('stops a cycle at its first repeat, and says so', () => {
        const a = new Error('a');
        const b = new Error('b', { cause: a });
        (a as { cause?: unknown }).cause = b;
        const record = recordOf((logger) => logger.error('cycle', a));
        expect(record.error?.causes?.map((c) => c.message)).toEqual([
            'Error: b',
            '[cause chain cycle: this link repeats an earlier one]',
        ]);
    });

    it('stops a deep chain after five links, and says so', () => {
        let error = new Error('link 0');
        for (let i = 1; i <= 20; i += 1) error = new Error(`link ${i}`, { cause: error });
        const causes = recordOf((logger) => logger.error('deep', error)).error?.causes ?? [];
        expect(causes).toHaveLength(6);
        expect(causes[5]).toEqual({ message: '[cause chain truncated after 5 links]' });
    });
});

describe('a cause is redacted like the error', () => {
    it('under the logger\'s own redact list', () => {
        const chunks: string[] = [];
        vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
            chunks.push(String(chunk));
            return true;
        }) as never);
        const logger = createLogger({ format: 'json', level: 'debug', redact: ['password', 'apiKey', 'pin'] });
        logger.error('withheld', new Error('w', { cause: { code: 'ECONNRESET', password: 'hunter2', apiKey: 'sk-live-1', pin: '0000' } }));
        const line = chunks.join('');
        for (const value of ['hunter2', 'sk-live-1', '0000']) expect(line).not.toContain(value);
        const record = JSON.parse(line.trim()) as ErrorRecord;
        expect(JSON.parse(record.error?.causes?.[0].message ?? '')).toEqual({
            code: 'ECONNRESET',
            password: '***REDACTED***',
            apiKey: '***REDACTED***',
            pin: '***REDACTED***',
        });
    });

    it('a link whose message read throws ends the chain in a marker, and the record is still written', () => {
        const unreadable = new Error('unreadable');
        Object.defineProperty(unreadable, 'message', { get() { throw new Error('getter'); } });
        const record = recordOf((logger) => logger.error('unreadable', new Error('w', { cause: unreadable })));
        expect(record.error?.causes).toEqual([{ message: '[cause chain link unreadable: reading it threw]' }]);
    });
});

/** Free text as an error carries it: every line pairs what is withheld with what must stand. */
const SECRET_TEXT = [
    'connect postgres://app:hunter2@db.internal:5432/crm failed',
    'GET https://api.example.com/v1?token=hunter2&page=2 answered 401',
    'dsn host=db.internal password=hunter2 dbname=crm',
    'x-api-key: hunter2',
    'token: Bearer hunter2 was refused',
    "{ apiKey: 'hunter2 hunter2', region: 'eu' }",
    'body {"client_secret":"hunter2 \\"hunter2","region":"eu"}',
    'body {\\"password\\":\\"hunter2 hunter2\\",\\"region\\":\\"eu\\"}',
    'refresh_tokens: ["hunter2", "hunter2"] region eu',
    'No such key: region (API key: abc123 key=abc123 )',
].join('\n');
const SECRET_TEXT_WITHHELD = [
    'connect postgres://***REDACTED***@db.internal:5432/crm failed',
    'GET https://api.example.com/v1?token=***REDACTED***&page=2 answered 401',
    'dsn host=db.internal password=***REDACTED*** dbname=crm',
    'x-api-key: ***REDACTED***',
    'token: ***REDACTED*** was refused',
    "{ apiKey: '***REDACTED***', region: 'eu' }",
    'body {"client_secret":"***REDACTED***","region":"eu"}',
    'body {\\"password\\":\\"***REDACTED***\\",\\"region\\":\\"eu\\"}',
    'refresh_tokens: ***REDACTED*** region eu',
    'No such key: region (API key: ***REDACTED*** key=***REDACTED*** )',
].join('\n');

/** Text a log line must keep word for word. */
const PLAIN_TEXT = [
    'Unrecognized key: "audience"',
    'Duplicate entry for key \'crm_account.email\'',
    'keyword: a monkey: b keys: 3 tokens: 4 secretary: c',
    'key === undefined, token => value, Token::parse',
    'Unexpected token } in JSON at position 3',
    'GET https://registry.npmjs.org/@objectstack/spec answered 404',
    '    at token (/srv/app/token.js:12:5)',
    '    at Object.key (file:///srv/app/api-key.mjs:3:4)',
].join('\n');

describe('an error\'s message and stack are redacted as text', () => {
    it('withholds URL userinfo and labelled values from the message, the stack and every cause, and keeps the rest', () => {
        const record = recordOf((logger) => logger.error(`failed: ${SECRET_TEXT}`, new Error(SECRET_TEXT, {
            cause: new Error(SECRET_TEXT, { cause: SECRET_TEXT }),
        }))) as ErrorRecord & { msg: string };
        expect(JSON.stringify(record)).not.toContain('hunter2');
        expect(record.msg).toBe(`failed: ${SECRET_TEXT_WITHHELD}`);
        expect(record.error?.message).toBe(SECRET_TEXT_WITHHELD);
        // The stack's first lines repeat the message; its frames stand.
        expect(record.error?.stack?.startsWith(`Error: ${SECRET_TEXT_WITHHELD}\n`)).toBe(true);
        expect(record.error?.stack).toMatch(/logger-error-cause\.test\.ts:\d+:\d+/);
        expect(record.error?.causes?.map((c) => c.message)).toEqual([`Error: ${SECRET_TEXT_WITHHELD}`, SECRET_TEXT_WITHHELD]);
    });

    it('judges a label by the logger\'s own redact words', () => {
        const chunks: string[] = [];
        vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
            chunks.push(String(chunk));
            return true;
        }) as never);
        createLogger({ format: 'json', redact: ['pin'] }).error('withheld', new Error('user_pin=0000 region: eu'));
        expect((JSON.parse(chunks.join('')) as ErrorRecord).error?.message).toBe('user_pin=***REDACTED*** region: eu');
    });

    it('CONTROL — ordinary words, file positions and line breaks stand', () => {
        const record = recordOf((logger) => logger.error(PLAIN_TEXT, new Error(PLAIN_TEXT))) as ErrorRecord & { msg: string };
        expect(record.msg).toBe(PLAIN_TEXT);
        expect(record.error?.message).toBe(PLAIN_TEXT);
        expect(record.error?.stack?.startsWith(`Error: ${PLAIN_TEXT}\n`)).toBe(true);
    });

    it('reads a long repetitive text in one pass', () => {
        // A rescan per character would not finish these inside the case's budget.
        for (const unit of ['a', 'A.', '://', '\\', 'password="', 'password=\'a\n', 'key ', 'key=[']) {
            const text = `password=${unit.repeat(50_000)}`;
            expect(recordOf((logger) => logger.error('long', new Error(text))).error?.message).toContain('***REDACTED***');
            vi.restoreAllMocks();
        }
    });
});

/**
 * The glued redact qualifiers (`CONCATENATED_SECRET_QUALIFIERS`, one copy in
 * `logger.ts` and one in `@objectstack/types`), each glued to a default word,
 * so an edit to either copy's list fails the parity block below.
 */
const GLUED_QUALIFIERS = [
    'access', 'account', 'admin', 'api', 'app', 'auth', 'bearer', 'client', 'csrf', 'db', 'database',
    'encryption', 'id', 'jwt', 'master', 'oauth', 'private', 'public', 'refresh', 'root', 'secret',
    'service', 'session', 'shared', 'sign', 'signing', 'ssh', 'token', 'user', 'webhook', 'xsrf',
];
const gluedQualifierCause = () => Object.fromEntries(GLUED_QUALIFIERS.map((qualifier) => [`${qualifier}key`, 'x']));

describe('parity — the logger and the fault log render one shape', () => {
    it('CONTROL — the glued-qualifier fixture is withheld field by field, so it exercises each qualifier', () => {
        const [line] = faultCauseChain(new Error('w', { cause: gluedQualifierCause() }));
        const parsed = JSON.parse(line.message) as Record<string, string>;
        expect(Object.keys(parsed)).toHaveLength(GLUED_QUALIFIERS.length);
        expect(Object.values(parsed).every((value) => value === '***REDACTED***')).toBe(true);
    });

    const cycle = () => {
        const a = new Error('a');
        (a as { cause?: unknown }).cause = new Error('b', { cause: a });
        return a;
    };
    const deep = () => {
        let error = new Error('link 0');
        for (let i = 1; i <= 9; i += 1) error = new Error(`link ${i}`, { cause: error });
        return error;
    };
    const fixtures: Array<[string, () => Error]> = [
        ['a nested Error chain', wrapped],
        ['a cycle', cycle],
        ['a deep chain', deep],
        ['a string cause', () => new Error('w', { cause: 'socket hang up' })],
        ['an object cause', () => new Error('w', { cause: { code: 'ECONNRESET' } })],
        ['an object cause that carries its own cause', () => new Error('w', { cause: { code: 'E4', cause: new Error(ROOT) } })],
        ['an Error cause with an empty stack', () => {
            const stackless = new Error(ROOT);
            stackless.stack = '';
            return new Error('w', { cause: stackless });
        }],
        ['a cause redacted like the error', () => new Error('w', { cause: { code: 'E1', password: 'p', apiKey: 'k' } })],
        ['field names under the default redact words, whole-word matched', () => new Error('w', {
            cause: {
                keys: ['a'], tokens: 3, monkey: 'm', keyword: 'k', secretary: 's', tokenizer: 't',
                apiKey: 'x', apikey: 'x', accesstoken: 'x', refresh_tokens: ['x'], clientSecret: 'x', password: 'x', API_KEY: 'x',
            },
        })],
        ['every glued qualifier on a default word', () => new Error('w', { cause: gluedQualifierCause() })],
        ['an array inside an object cause', () => new Error('w', {
            cause: { code: 'E3', attempts: [{ host: 'db-1', password: 'x' }, { host: 'db-2', authToken: 'y' }] },
        })],
        ['an object cause that cannot be serialized', () => {
            const loop: Record<string, unknown> = { code: 'E2' };
            loop.self = loop;
            return new Error('w', { cause: loop });
        }],
        ['a link whose message read throws', () => {
            const unreadable = new Error('unreadable');
            Object.defineProperty(unreadable, 'message', { get() { throw new Error('getter'); } });
            return new Error('w', { cause: new Error('mid', { cause: unreadable }) });
        }],
        ['free text with secrets in it', () => new Error('w', { cause: new Error(SECRET_TEXT, { cause: SECRET_TEXT }) })],
        ['free text with none', () => new Error('w', { cause: PLAIN_TEXT })],
        ['an object cause with secrets inside its strings', () => new Error('w', { cause: { code: 'E5', detail: SECRET_TEXT, at: [SECRET_TEXT] } })],
        ['a throwing cause getter', () => {
            const hostile = new Error('w');
            Object.defineProperty(hostile, 'cause', { get() { throw new Error('getter'); } });
            return hostile;
        }],
    ];
    it.each(fixtures)('%s', (_name, make) => {
        const error = make();
        const record = recordOf((logger) => logger.error('parity', error));
        // The record omits `causes` when the chain is empty; the fault log's helper answers `[]`.
        expect(record.error?.causes ?? []).toEqual(faultCauseChain(error));
    });
});

/**
 * The two redact word lists, read off `logger.ts` itself: the glued
 * qualifiers and `ObjectLogger`'s default `redact`. The behavioural fixtures
 * above red a word dropped from either copy; these red a word added to this
 * one (the `@objectstack/types` and `@objectstack/observability` copies carry
 * the same pin in their own tests).
 */
describe('the redact word lists equal the fixture, in both directions', () => {
    const source = readFileSync(new URL('./logger.ts', import.meta.url), 'utf8');
    const declaredWords = (declaration: RegExp): string[] => {
        const matches = [...source.matchAll(declaration)];
        expect(matches).toHaveLength(1);
        return [...matches[0][1].matchAll(/'([^']*)'/g)].map((match) => match[1]).sort();
    };

    it('the default redact list', () => {
        expect(declaredWords(/redact: config\.redact \?\? \[([^\]]*)\]/g)).toEqual(['key', 'password', 'secret', 'token']);
    });

    it('CONCATENATED_SECRET_QUALIFIERS', () => {
        expect(declaredWords(/const CONCATENATED_SECRET_QUALIFIERS = new Set\(\[([^\]]*)\]\)/g)).toEqual([...GLUED_QUALIFIERS].sort());
    });
});
