import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import config from './objectstack.config.js';
import { Article, Company, Contact } from './src/objects/index.js';
import { OverviewDashboard } from './src/dashboards/index.js';
import * as apps from './src/apps/index.js';
import { articles } from './src/data/index.js';
import { StarterStaffPermissionSet } from './src/security/index.js';

// Boots THIS app (its objects, its plugins, the services it requires) on the
// real ObjectStack engine, in this process, with an in-memory database and no
// server port, then asserts on what the engine does. Nothing is mocked: a
// write through `stack.hooks.run` takes the same path as a write over the REST
// API, through validation, the permission checks and every hook the app binds,
// and `stack.apiAs` calls the same HTTP routes the Console calls.
//
// The same handle runs a flow (`stack.flows.run`), an action
// (`stack.actions.run`), a validation pass without writing (`stack.validate`),
// seeds fixtures (`stack.seed`) and reads rows as a given user (`stack.rows`).
// The README of `@objectstack/verify` (in node_modules) documents each one.
//
// Objects and the app are addressed by the definitions they are imported as
// (`Company.name`), never by a typed-out string: scaffolding renamed them to
// carry this project's namespace, and adding your own works the same way.
describe('the starter: companies, contacts and help articles, with tasks and notes in the menu', () => {
  let stack: VerifyStack;
  let admin: string;

  beforeAll(async () => {
    stack = await bootStack(config);
    // The development admin the stack seeds: a bearer token to act as.
    admin = await stack.signIn();
  });

  afterAll(async () => {
    await stack?.stop();
  });

  it('a company cannot be saved without a name', async () => {
    // `name` is declared `required` in src/objects/company.object.ts, and the
    // engine refuses the write with its own error, naming the field.
    await expect(
      stack.hooks.run(Company.name, 'insert', { type: 'customer' }, { as: admin }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'name', code: 'required' }],
    });

    // The same company with a name is saved, so the refusal above was the
    // missing name and nothing else.
    const company = await stack.hooks.run(
      Company.name,
      'insert',
      { name: 'Northwind Trading', type: 'customer' },
      { as: admin },
    );
    expect(company.name).toBe('Northwind Trading');
  });

  it('a contact belongs to a company', async () => {
    const company = await stack.hooks.run(Company.name, 'insert', { name: 'Blue Harbor' }, { as: admin });
    const contact = await stack.hooks.run(
      Contact.name,
      'insert',
      { name: 'Sophia Martin', company: company.id },
      { as: admin },
    );
    expect(contact.company).toBe(company.id);
  });

  it('the sample help articles are loaded, one of them a draft', async () => {
    // src/data/articles.ts seeds them on boot; read them the way the Console
    // does, through the data route.
    const res = await stack.apiAs(admin, 'GET', `/data/${Article.name}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    const envelope = body?.data ?? body;
    const rows: { title: string; status: string }[] = Array.isArray(envelope)
      ? envelope
      : (envelope?.records ?? envelope?.items ?? []);
    expect(rows.map((r) => r.title)).toContain('Set up your new laptop');
    expect(rows.filter((r) => r.status === 'draft')).toHaveLength(1);
  });

  it('the menu lists companies, contacts, articles, tasks and notes, then the overview', async () => {
    // Read the app the way the Console does, from the booted stack. Tasks and
    // notes are the platform's own objects, not this project's.
    const app = Object.values(apps)[0];
    const res = await stack.apiAs(admin, 'GET', `/meta/app/${app.name}`);
    expect(res.status).toBe(200);
    // The answer wraps the app as `item`, inside a `data` envelope or without one.
    const body = await res.json();
    const envelope = body?.data ?? body;
    const served = envelope?.item ?? envelope;
    const entries = (served?.navigation ?? []).map(
      (n: { objectName?: string; dashboardName?: string }) => n.objectName ?? n.dashboardName,
    );
    expect(entries).toEqual([Company.name, Contact.name, Article.name, 'sys_task', 'sys_note', OverviewDashboard.name]);
  });
});

// Who may do what (src/security/member.permission.ts and
// src/security/permission-sets.ts). A colleague the owner invites is a plain
// member with no grant of their own: the member set, bound to every member at
// boot, is what lets them work with the companies, contacts and articles.
// Exporting is the staff set's, which nobody holds until an administrator
// grants it — the owner included.
describe('who may do what: a member works with the records, a holder of the staff set exports them', () => {
  let stack: VerifyStack;
  let admin: string;
  let member: string;

  /** The rows of a list answer, inside a `data` envelope or without one. */
  const rowsOf = (body: any): { id: string }[] => {
    const envelope = body?.data ?? body;
    return Array.isArray(envelope) ? envelope : (envelope?.records ?? envelope?.items ?? []);
  };

  beforeAll(async () => {
    stack = await bootStack(config);
    admin = await stack.signIn();
    // A new sign-up is a plain member of the organization, as an invited
    // colleague is: no administrator set, and no grant of their own.
    member = await stack.signUp('member@example.com');
    await stack.hooks.run(Company.name, 'insert', { name: 'Contoso' }, { as: admin });
  });

  afterAll(async () => {
    await stack?.stop();
  });

  it('a member lists the companies, adds a contact and edits it', async () => {
    const list = await stack.apiAs(member, 'GET', `/data/${Company.name}`);
    expect(list.status).toBe(200);
    const companies = rowsOf(await list.json());
    expect(companies.length).toBeGreaterThan(0);

    const created = await stack.apiAs(member, 'POST', `/data/${Contact.name}`, {
      name: 'Ada Park',
      company: companies[0].id,
    });
    expect(created.status).toBe(201);
    const body = await created.json();
    const id = body?.id ?? body?.data?.id ?? body?.record?.id;
    const edited = await stack.apiAs(member, 'PATCH', `/data/${Contact.name}/${id}`, { title: 'Buyer' });
    expect(edited.status).toBe(200);

    // The member set grants no delete: the refusal shows the grants are what
    // answered above, not an open door. Its code names the permission check,
    // so a 403 from anywhere else does not pass for it.
    const removed = await stack.apiAs(member, 'DELETE', `/data/${Contact.name}/${id}`);
    expect(removed.status).toBe(403);
    const refusal = await removed.json();
    expect(refusal?.code ?? refusal?.error?.code).toBe('PERMISSION_DENIED');
  });

  it('nobody exports until the staff set is granted; its holder then does', async () => {
    // The member set carries no export, and neither do the administrator sets.
    for (const token of [member, admin]) {
      const refused = await stack.apiAs(token, 'GET', `/data/${Company.name}/export`);
      expect(refused.status).toBe(403);
      const body = await refused.json();
      expect(body?.code ?? body?.error?.code).toBe('EXPORT_NOT_PERMITTED');
    }

    // The owner grants the staff set to themself, as Setup does.
    const session = await (await stack.apiAs(admin, 'GET', '/auth/get-session')).json();
    const granted = await stack.apiAs(admin, 'POST', '/data/sys_user_permission_set', {
      user_id: session.user.id,
      permission_set: StarterStaffPermissionSet.name,
      // A set given to a person directly states when it ends and why.
      valid_until: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      reason: 'Export check',
    });
    expect(granted.status).toBe(201);

    const exported = await stack.apiAs(admin, 'GET', `/data/${Company.name}/export`);
    expect(exported.status).toBe(200);
    expect(await exported.text()).toContain('Contoso');
  });
});

// The help articles are also a knowledge source
// (src/knowledge/articles.knowledge-source.ts), served only where an embedder
// is configured. These two boots add the app's MCP server (`requires: 'mcp'`,
// which `pnpm dev` mounts on its own) so the test reads the tools an AI client
// is offered.
describe('the help articles as a knowledge source', () => {
  const withMcp = { ...config, requires: [...(config.requires ?? []), 'mcp'] };

  /** One MCP JSON-RPC call over the app's `/mcp` endpoint, as `token`. */
  async function mcp(stack: VerifyStack, token: string, method: string, params: Record<string, unknown> = {}) {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.error).toBeUndefined();
    return body.result;
  }

  async function toolNames(stack: VerifyStack, token: string): Promise<string[]> {
    const listed = await mcp(stack, token, 'tools/list');
    return (listed?.tools ?? []).map((t: { name: string }) => t.name);
  }

  it('with no embedder: the boot is quiet about it, and AI clients are offered no search_knowledge', async () => {
    // Every line the boot prints, to read the warnings and errors back.
    const printed: string[] = [];
    const capture = (stream: NodeJS.WriteStream) =>
      vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
        printed.push(String(chunk));
        return true;
      });
    const spies = [capture(process.stdout), capture(process.stderr)];
    let stack: VerifyStack | undefined;
    try {
      stack = await bootStack(withMcp);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
    try {
      const loud = printed.filter((line) => /\b(WARN|ERROR|FATAL)\b/.test(line) && /knowledge/i.test(line));
      expect(loud).toEqual([]);

      const names = await toolNames(stack, await stack.signIn());
      // The MCP server is up and lists the record tools, so the absence below
      // is the knowledge tool's alone.
      expect(names).toContain('get_record');
      expect(names).not.toContain('search_knowledge');
    } finally {
      await stack.stop();
    }
  });

  it('with an embedder: each published section is one passage, found by search', async () => {
    // A small, deterministic stand-in for a real embedding provider: texts
    // that share words get close vectors. A deployment saves a real provider
    // in Settings instead; nothing here leaves the process.
    class WordEmbedder {
      readonly id = 'test-words';
      readonly model = 'test-words';
      readonly dimensions = 64;
      async embed(texts: string[]): Promise<number[][]> {
        return texts.map((text) => {
          const v = new Array<number>(this.dimensions).fill(0);
          for (const word of text.toLowerCase().split(/\W+/).filter(Boolean)) {
            let h = 0;
            for (const ch of word) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
            v[h % this.dimensions] += 1;
          }
          const norm = Math.hypot(...v) || 1;
          return v.map((x) => x / norm);
        });
      }
    }
    const embedderPlugin = {
      name: 'test.embedder',
      version: '0.0.0',
      init: async (ctx: { registerService(name: string, service: unknown): void }) => {
        ctx.registerService('embedder', new WordEmbedder());
      },
    };

    const stack = await bootStack(withMcp, { extraPlugins: [embedderPlugin] });
    try {
      const token = await stack.signIn();
      expect(await toolNames(stack, token)).toContain('search_knowledge');

      type Hit = { title?: string; headingPath?: string[]; snippet: string };
      const search = async (query: string, topK: number): Promise<Hit[]> => {
        const answer = await mcp(stack, token, 'tools/call', { name: 'search_knowledge', arguments: { query, topK } });
        const text = answer?.content?.[0]?.text ?? '{}';
        return JSON.parse(text)?.hits ?? [];
      };
      // The first build runs as the server starts; wait for it.
      let hits: Hit[] = [];
      for (let i = 0; i < 100 && hits.length === 0; i++) {
        hits = await search('the printer is out of paper', 1);
        if (hits.length === 0) await new Promise((r) => setTimeout(r, 100));
      }
      expect(hits[0]?.headingPath).toEqual(['Wi-Fi and printing FAQ', 'Why is my print job stuck?']);
      expect(hits[0]?.snippet).toContain('out of paper');

      // One passage per `##` section of each published article, under the
      // article's title and the section's: searching a section's own heading
      // finds that section. Every passage sits under two headings, so none
      // holds a title alone, and the draft has no passage at all.
      const sections = (status: string) =>
        articles.records
          .filter((a) => a.status === status)
          .flatMap((a) => [...String(a.body).matchAll(/^## (.+)$/gm)].map((m) => [String(a.title), m[1]]));
      for (const [title, section] of sections('published')) {
        const found = await search(section, 3);
        expect(found.map((h) => h.headingPath), section).toContainEqual([title, section]);
        for (const hit of found) expect(hit.headingPath).toHaveLength(2);
      }
      const draft = sections('draft');
      expect(draft.length).toBeGreaterThan(0);
      for (const [title, section] of draft) {
        const found = await search(section, 20);
        expect(found.map((h) => h.title)).not.toContain(title);
      }
    } finally {
      await stack.stop();
    }
  });
});
