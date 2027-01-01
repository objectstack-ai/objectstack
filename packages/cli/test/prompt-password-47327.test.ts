// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47327 — the hidden password prompt of `os register`,
 * `os cloud login` and `os login`, each run as the command itself on a
 * stand-in terminal.
 *
 * The stand-in does what a real one does with input: while raw mode is off it
 * shows what is typed, and it holds the input until someone reads. So a
 * password typed at the very moment the prompt appears lands in the gap
 * between the prompt and raw mode every time, not once in a hundred runs.
 */

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, it, expect, vi, afterEach } from 'vitest';
import Register from '../src/commands/register.js';
import CloudLogin from '../src/commands/cloud/login.js';
import AuthLogin from '../src/commands/login.js';

const SAMPLE = 'sample-words';
const PROMPT = 'Password: ';

/** The plain-line reader's answer, and how often it was asked. */
const line = vi.hoisted(() => ({ answer: '', asked: [] as string[] }));

vi.mock('node:readline/promises', () => ({
  createInterface: () => ({
    question: async (prompt: string) => {
      line.asked.push(prompt);
      return line.answer;
    },
    once: () => {},
    off: () => {},
    close: () => {},
  }),
}));
vi.mock('../src/utils/auth-config.js', () => ({
  writeAuthConfig: vi.fn(async () => {}),
  readAuthConfig: vi.fn(async () => { throw new Error('none stored'); }),
}));
vi.mock('../src/utils/cloud-config.js', async (original) => ({
  ...(await original<typeof import('../src/utils/cloud-config.js')>()),
  readCloudConfig: vi.fn(async () => { throw new Error('none stored'); }),
  tryReadCloudConfig: vi.fn(async () => undefined),
  writeCloudConfig: vi.fn(async () => {}),
}));

/** A terminal: echoes while raw mode is off, holds input until it is read. */
class Terminal extends EventEmitter {
  isTTY: boolean;
  raw = false;
  paused = true;
  screen = '';
  /** Chunks to type once the prompt is on the screen, the first in the same instant. */
  private script: string[];
  private held: string[] = [];

  constructor(isTTY: boolean, script: string[]) {
    super();
    this.isTTY = isTTY;
    this.script = script;
  }
  setRawMode(mode: boolean) { this.raw = mode; return this; }
  setEncoding() { return this; }
  resume() { this.paused = false; this.deliver(); return this; }
  pause() { this.paused = true; return this; }
  type(chunk: string) {
    if (!this.raw) this.screen += chunk;
    this.held.push(chunk);
    this.deliver();
  }
  write(text: string) {
    this.screen += text;
    if (text === PROMPT) {
      const [first, ...rest] = this.script;
      this.script = [];
      if (first !== undefined) this.type(first);
      for (const chunk of rest) this.type(chunk);
    }
    return true;
  }
  private deliver() {
    setImmediate(() => {
      while (!this.paused && this.listenerCount('data') > 0 && this.held.length > 0) this.emit('data', this.held.shift()!);
    });
  }
}

const COMMANDS = [
  ['os register', Register, ['--email', 'dev@example.com', '--name', 'Dev']],
  ['os cloud login', CloudLogin, ['--email', 'dev@example.com']],
  ['os login', AuthLogin, ['--email', 'dev@example.com']],
] as const;

/** Run a command on the terminal; resolves to the password that reached the server. */
async function run(command: (typeof COMMANDS)[number][1], argv: readonly string[], terminal: Terminal): Promise<unknown> {
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    sent.push((JSON.parse(String(init?.body ?? '{}')) as { password?: string }).password);
    const body = { token: 'tok', user: { id: 'usr', email: 'dev@example.com' } };
    return { ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) };
  }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const stdout = Object.assign(new PassThrough(), {
    isTTY: true,
    write: (text: string) => terminal.write(text),
    clearLine: () => { terminal.screen += '<clear>'; return true; },
    cursorTo: () => true,
  });
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(terminal as unknown as typeof process.stdin);
  vi.spyOn(process, 'stdout', 'get').mockReturnValue(stdout as unknown as typeof process.stdout);
  await command.run([...argv, '--url', 'http://127.0.0.1:9']);
  expect(sent).toHaveLength(1);
  return sent[0];
}

describe.each(COMMANDS)('%s — the hidden password prompt (objectstack#47327)', (_name, command, argv) => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    line.asked.length = 0;
  });

  it.each([['LF', '\n'], ['CR', '\r']])('a password pasted with its trailing %s is taken at once, and never shown', async (_end, enter) => {
    const terminal = new Terminal(true, [SAMPLE + enter]);
    await expect(run(command, argv, terminal)).resolves.toBe(SAMPLE);
    expect(terminal.screen).toBe(`${PROMPT}${'*'.repeat(SAMPLE.length)}\n`);
    expect(terminal.raw).toBe(false);
  });

  it('typed key by key: backspace takes one character back, Enter ends it', async () => {
    const terminal = new Terminal(true, ['a', 'b', 'x', '\u007f', 'c', '\r']);
    await expect(run(command, argv, terminal)).resolves.toBe('abc');
    expect(terminal.screen).toBe(`${PROMPT}***<clear>${PROMPT}***\n`);
  });

  it('Ctrl+C gives the terminal back and interrupts the command; nothing is sent', async () => {
    const terminal = new Terminal(true, ['a', '\u0003']);
    const interrupted = new Promise<unknown[]>((done) => {
      vi.spyOn(process, 'kill').mockImplementation((...args) => { done(args); return true; });
    });
    void run(command, argv, terminal).catch(() => {});
    await expect(interrupted).resolves.toEqual([process.pid, 'SIGINT']);
    expect(terminal.raw).toBe(false);
    expect(terminal.listenerCount('data')).toBe(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('input that is not a terminal is read as one plain line', async () => {
    line.answer = SAMPLE;
    const terminal = new Terminal(false, []);
    await expect(run(command, argv, terminal)).resolves.toBe(SAMPLE);
    expect(line.asked).toEqual([PROMPT]);
    expect(terminal.screen).toBe('');
  });
});
