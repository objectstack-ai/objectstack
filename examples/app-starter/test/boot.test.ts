// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The starter, installed for real: the package goes in through the
 * marketplace install door as an unmanaged copy with its sample data (the
 * starter path), its menu carries the three object entries (companies,
 * contacts, articles) and not the platform's tasks and notes, and uninstalling it
 * removes companies, contacts and articles while every task and note stays.
 *
 * One boot of a host with nothing of its own, every phase in `beforeAll`; the
 * `it`s only read what the phases recorded. The task and the note are written
 * through the data route before the uninstall, so "they survive" is read off
 * rows that existed, not off an empty table. The menu and every read go
 * through the HTTP routes the Console uses.
 *
 * The install body is the build-shaped artifact: the normalized stack,
 * JSON-round-tripped. The starter carries no callable (no hook, function or
 * action handler), so there is nothing for the build's lowering to bind.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { defineStack, normalizeStackInput } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import stack from '../objectstack.config.js';

const ROUTE = '/marketplace/install-local';
const PACKAGE_ID = 'com.example.starter';

/** A host that brings nothing of its own: whatever the menu shows, the install put there. */
const HOST = defineStack({
  manifest: {
    id: 'com.example.starter-test-host',
    namespace: 'sthost',
    version: '0.0.0',
    type: 'app',
    name: 'Starter test host',
  },
});

interface Answer { status: number; body: any }

async function json(res: Response): Promise<Answer> {
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** The record a meta or data read answers, whatever envelope it wraps it in. */
function unwrap(answer: Answer): any {
  const body = answer.body?.data ?? answer.body;
  return body?.item ?? body;
}

/** The rows a data list answers, whatever envelope it wraps them in. */
function rows(answer: Answer): any[] {
  const body = answer.body?.data ?? answer.body;
  return Array.isArray(body) ? body : Array.isArray(body?.records) ? body.records : Array.isArray(body?.items) ? body.items : [];
}

function installBody(): Record<string, unknown> {
  const artifact = JSON.parse(JSON.stringify(normalizeStackInput(stack as never))) as Record<string, any>;
  return {
    manifest: { ...artifact, id: artifact.manifest.id, version: artifact.manifest.version },
    installMode: 'unmanaged',
    seedSampleData: true,
  };
}

describe('app-starter — installed as a starter, menu, uninstall', () => {
  let booted: VerifyStack;
  let storageDir: string;

  let install: Answer;
  let base: string | undefined;
  let app: Answer;
  let companies: Answer;
  let contacts: Answer;
  let articles: Answer;
  let task: Answer;
  let note: Answer;
  let uninstall: Answer;
  const after: Record<string, Answer> = {};

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'app-starter-install-'));
    booted = await bootStack(HOST, {
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    const token = await booted.signIn();
    const call = async (method: string, path: string, body?: unknown) => json(await booted.apiAs(token, method, path, body));

    install = await call('POST', ROUTE, installBody());
    // The copy is a writable package of its own, beside the package id.
    base = install.body?.data?.targetPackageId;

    app = await call('GET', '/meta/app/biz_app');
    companies = await call('GET', '/data/biz_company');
    contacts = await call('GET', '/data/biz_contact');
    articles = await call('GET', '/data/biz_article');

    task = await call('POST', '/data/sys_task', { title: 'Call Northwind about the renewal' });
    note = await call('POST', '/data/sys_note', { title: 'Northwind visit', body: 'Met the purchasing team.' });

    uninstall = await call('DELETE', `/packages/${base}`);

    after.company = await call('GET', '/meta/object/biz_company');
    after.contact = await call('GET', '/meta/object/biz_contact');
    after.article = await call('GET', '/meta/object/biz_article');
    after.app = await call('GET', '/meta/app/biz_app');
    after.task = await call('GET', `/data/sys_task/${unwrap(task)?.id}`);
    after.note = await call('GET', `/data/sys_note/${unwrap(note)?.id}`);
  }, 180_000);

  afterAll(async () => {
    await booted?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('installs as an unmanaged copy with its sample companies and contacts', () => {
    expect(install.status, JSON.stringify(install.body)).toBe(200);
    expect(install.body?.data?.installMode).toBe('unmanaged');
    expect(base).toBe(`${PACKAGE_ID}-copy`);
    expect(rows(companies).length, JSON.stringify(companies.body)).toBe(5);
    expect(rows(contacts).length, JSON.stringify(contacts.body)).toBe(6);
    const northwind = rows(companies).find((c) => c.name === 'Northwind Trading');
    const olivia = rows(contacts).find((c) => c.email === 'olivia@northwind.example');
    expect(olivia?.company).toBe(northwind?.id);
  });

  it('installs its sample help articles, one of them a draft', () => {
    expect(articles.status, JSON.stringify(articles.body)).toBe(200);
    expect(rows(articles).map((a) => a.title).sort()).toEqual([
      'Meeting rooms reference',
      'Set up your new laptop',
      'Share files with your team',
      'Wi-Fi and printing FAQ',
    ]);
    expect(rows(articles).filter((a) => a.status === 'draft').map((a) => a.title)).toEqual(['Share files with your team']);
  });

  it('the menu carries companies, contacts and articles, and leaves tasks and notes to the workbench', () => {
    expect(app.status, JSON.stringify(app.body)).toBe(200);
    const objectEntries = (unwrap(app)?.navigation ?? [])
      .filter((n: any) => n.type === 'object')
      .map((n: any) => n.objectName);
    expect(objectEntries).toEqual(['biz_company', 'biz_contact', 'biz_article']);
    // Absent from this menu only: the next test writes one of each, so both
    // objects are on the platform.
    expect((stack.objects ?? []).map((o) => o.name).sort()).toEqual(['biz_article', 'biz_company', 'biz_contact']);
  });

  it('precondition: a task and a note were written before the uninstall', () => {
    expect(task.status, JSON.stringify(task.body)).toBeLessThan(300);
    expect(note.status, JSON.stringify(note.body)).toBeLessThan(300);
    expect(unwrap(task)?.id).toBeTruthy();
    expect(unwrap(note)?.id).toBeTruthy();
  });

  it('uninstall removes companies, contacts, articles and the app', () => {
    expect(uninstall.status, JSON.stringify(uninstall.body)).toBe(200);
    expect(after.company.status, JSON.stringify(after.company.body)).toBe(404);
    expect(after.contact.status, JSON.stringify(after.contact.body)).toBe(404);
    expect(after.article.status, JSON.stringify(after.article.body)).toBe(404);
    expect(after.app.status, JSON.stringify(after.app.body)).toBe(404);
  });

  it('uninstall leaves every task and note in place', () => {
    expect(after.task.status, JSON.stringify(after.task.body)).toBe(200);
    expect(unwrap(after.task)?.id).toBe(unwrap(task).id);
    expect(after.note.status, JSON.stringify(after.note.body)).toBe(200);
    expect(unwrap(after.note)?.id).toBe(unwrap(note).id);
  });
});

/**
 * The help-article knowledge source on a host that serves knowledge and has
 * no embedder (ADR-0161 K8, item 12): the source is held, and the package
 * that carries it still installs and duplicates. A duplicate copies each
 * knowledge source again, and while the service is held that door is not
 * refused. The host asks for the knowledge service itself
 * (`requires: ['knowledge']`): the starter is installed into it, so none of
 * the host's own items would mount the service.
 */
describe('app-starter — on a host that serves knowledge with no embedder', () => {
  let booted: VerifyStack;
  let storageDir: string;
  let install: Answer;
  let duplicate: Answer;
  let copied: Answer;
  let held: string[] = [];
  let reading: unknown;
  let tools: string[] = [];

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'app-starter-knowledge-'));
    booted = await bootStack(defineStack({ ...HOST, requires: ['knowledge'] }), {
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    const token = await booted.signIn();
    const call = async (method: string, path: string, body?: unknown) => json(await booted.apiAs(token, method, path, body));

    install = await call('POST', ROUTE, installBody());
    const base = install.body?.data?.targetPackageId;
    duplicate = await call('POST', `/packages/${base}/duplicate`, { targetPackageId: `${PACKAGE_ID}-second` });
    copied = await call('GET', '/meta/knowledge_source');
    const knowledge = await booted.kernel.getServiceAsync<any>('knowledge');
    held = knowledge.describeSources().map((s: { id: string }) => s.id);
    reading = knowledge.heldReading();
    tools = knowledge.knowledgeTools().definitions.map((d: { name: string }) => d.name);
  }, 180_000);

  afterAll(async () => {
    await booted?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('the package carries the help-article source', () => {
    expect((stack.knowledgeSources ?? []).map((s) => s.name)).toEqual(['biz_articles']);
    expect(install.status, JSON.stringify(install.body)).toBe(200);
  });

  it('duplicating the installed starter copies the source, which is not refused while knowledge is held', () => {
    expect(duplicate.status, JSON.stringify(duplicate.body)).toBe(200);
    const answer = duplicate.body?.data ?? {};
    expect(answer.targetPackageId).toBe(`${PACKAGE_ID}-second`);
    expect(answer.copied).toContainEqual({ type: 'knowledge_source', name: 'starter_second_articles' });
    expect((answer.failed ?? []).filter((f: { type: string }) => f.type === 'knowledge_source')).toEqual([]);
    const packages = (copied.body?.items ?? []).map((i: { _packageId?: string }) => i._packageId);
    expect(packages, JSON.stringify(copied.body)).toEqual(expect.arrayContaining([`${PACKAGE_ID}-copy`, `${PACKAGE_ID}-second`]));
  });

  it('both sources are held by the knowledge service, which offers no tool', () => {
    expect(held.sort()).toEqual(['biz-biz_articles', 'starter_second-starter_second_articles']);
    expect(reading).toMatchObject({ embedder: expect.any(String) });
    expect(tools).toEqual([]);
  });
});

/**
 * The same duplicate on a host that runs no knowledge service: the host asks
 * for nothing (no `requires`), and the starter is installed into it, so no
 * item of the host's own mounts the service. The source rides along unserved,
 * as it does while the service is held (ruling A on #38374, 7380897321): the
 * whole package copies, its seeds included, and the copy's source is inert
 * like the original's.
 */
describe('app-starter — on a host with no knowledge service', () => {
  let booted: VerifyStack;
  let storageDir: string;
  let install: Answer;
  let duplicate: Answer;
  let copied: Answer;
  let knowledge: unknown;

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'app-starter-no-knowledge-'));
    booted = await bootStack(HOST, {
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    const token = await booted.signIn();
    const call = async (method: string, path: string, body?: unknown) => json(await booted.apiAs(token, method, path, body));

    install = await call('POST', ROUTE, installBody());
    const base = install.body?.data?.targetPackageId;
    duplicate = await call('POST', `/packages/${base}/duplicate`, { targetPackageId: `${PACKAGE_ID}-second` });
    copied = await call('GET', '/meta/knowledge_source');
    knowledge = await booted.kernel.getServiceAsync('knowledge').catch(() => undefined);
  }, 180_000);

  afterAll(async () => {
    await booted?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('precondition: no knowledge service runs on this host', () => {
    expect(install.status, JSON.stringify(install.body)).toBe(200);
    expect(knowledge).toBeUndefined();
  });

  it('duplicating the installed starter succeeds, the source copied unserved and no seed refused', () => {
    expect(duplicate.status, JSON.stringify(duplicate.body)).toBe(200);
    const answer = duplicate.body?.data ?? {};
    expect(answer.success, JSON.stringify(answer)).toBe(true);
    expect(answer.failed ?? [], JSON.stringify(answer)).toEqual([]);
    expect(answer.copied).toContainEqual({ type: 'knowledge_source', name: 'starter_second_articles' });
    const packages = (copied.body?.items ?? []).map((i: { _packageId?: string }) => i._packageId);
    expect(packages, JSON.stringify(copied.body)).toEqual(expect.arrayContaining([`${PACKAGE_ID}-copy`, `${PACKAGE_ID}-second`]));
  });
});
