// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Claude Code for a film: a home of its own inside the work directory, so that no account, setting or project of
// this machine is read or filmed. It reaches its model through the AI gateway, with the key in AI_GATEWAY_API_KEY.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Refusal } from './refusal.mjs';

const MODEL = 'anthropic/claude-haiku-5.5';
const GATEWAY = 'https://ai-gateway.vercel.sh';
/** What the network needs, and nothing else of this machine's environment. */
const PASSED = ['PATH', 'HTTPS_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];
const SIGN_IN_MS = 40_000;

const withoutEscapes = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');

export const claudeCodeReady = () => {
  if (!process.env.AI_GATEWAY_API_KEY) throw new Refusal(2, 'the last lesson runs Claude Code through the AI gateway: set AI_GATEWAY_API_KEY');
};

/** `project` is the directory its projects go in; `run`, `login` and `ask` take one of them as `cwd`. */
export function openClaudeCode(dir) {
  const project = join(dir, 'claude');
  const home = join(project, 'home');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true }));
  const env = {
    ...Object.fromEntries(PASSED.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))),
    HOME: home, LANG: 'C.UTF-8', TERM: 'xterm-256color', NO_PROXY: 'localhost,127.0.0.1', no_proxy: 'localhost,127.0.0.1',
    ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: process.env.AI_GATEWAY_API_KEY, ANTHROPIC_API_KEY: '',
    ANTHROPIC_MODEL: MODEL, ANTHROPIC_SMALL_FAST_MODEL: MODEL, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
  const run = (args, cwd) => new Promise((ok, fail) => {
    const child = spawn('claude', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
    child.on('error', () => fail(new Refusal(2, 'Claude Code is not installed: there is no `claude` on the PATH')));
    child.on('close', (status) => (status === 0 ? ok(out) : fail(new Refusal(5, `claude ${args[0]} failed: ${out.slice(-600)}`))));
  });
  return {
    project,
    run,
    /** Sign in to an MCP server. `url` is the page a person opens; `done` settles when Claude Code has its token. */
    login(name, cwd) {
      // The address is printed for a terminal, so it gets one that is wide enough not to break it.
      const child = spawn('script', ['-qfec', `claude mcp login ${name} --no-browser`, '/dev/null'], { cwd, env: { ...env, COLUMNS: '4000' }, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      const until = async (found, what) => {
        for (const end = Date.now() + SIGN_IN_MS; Date.now() < end; await new Promise((r) => setTimeout(r, 500))) {
          const hit = found(withoutEscapes(out));
          if (hit) return hit;
        }
        child.kill();
        throw new Refusal(5, `${what} did not come: ${withoutEscapes(out).slice(-300)}`);
      };
      return {
        url: until((t) => t.match(/http:\/\/localhost:\d+\S*authorize\S+/)?.[0], 'the sign-in address'),
        get done() { return until((t) => /Authenticated with/.test(t), 'the sign-in').finally(() => child.kill()); },
      };
    },
    /** Ask once, with the tools of `server` allowed; gives back every event of the run. */
    async ask(prompt, cwd, server = 'objectos') {
      const out = await run(['-p', prompt, '--allowedTools', `mcp__${server}`, '--output-format', 'stream-json', '--verbose'], cwd);
      return out.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    },
  };
}
