// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The print service on a real showcase boot: `PrintServicePlugin` composed
// explicitly beside the real storage and audit plugins, and its refusal chain
// and its answer judged by the REAL services a deployment composes — the
// metadata service's pages and objects, and the data engine's row-level
// security read as the caller.
//
// A print hands the PDF back and stores nothing (the maintainer's
// print-download ruling): the file-attachments service is composed here and
// never written through, so `sys_file` and `sys_attachment` stay as they were.
//
// Two layers, on the same boot:
//
//  - **The plugin as composed** (no engine configured here): `status()` says
//    so, and a print is refused `503` after the principal check and before any
//    page is read.
//  - **The service over the real kernel services**, with the two parts that
//    need a browser or the auth mint stood in by recording doubles: the page
//    and record refusals in the ruled order, and a successful print — the PDF
//    handed back under the invoice's display name, with the session revoked
//    after it, and no row written. The engine itself is pinned against a real
//    Chromium on both placements in `@objectstack/service-print`'s own suite;
//    the console route it loads is the console's.
//
// The boot keeps the showcase's own default profile, as `objectstack serve`
// wires it, and the member holds the app's `showcase_contributor`. The showcase's print page is `showcase_invoice_document`, the invoice's
// default record page; its select RLS (`owner == current_user.email`) is what
// hides another user's invoice from a contributor. The app's `showcase_auditor`
// reads every invoice and edits none: read access is the whole permission a
// print asks, so the auditor prints.
//
// A second member, `print-attacher`, holds the contributor's set plus the one
// grant an app ships when it lets members attach files: `sys_attachment`
// read and create, and nothing on `sys_file`. Their print writes nothing
// either: the grant is never used by a print.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VerifyStack } from '@objectstack/verify';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SecurityPlugin, appSecurityPluginOptions, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { PermissionSetSchema } from '@objectstack/spec/security';
import showcaseStack from '@objectstack/example-showcase';
import { bootShowcase } from './showcase-boot.js';
import { PrintServicePlugin } from '../../../services/service-print/src/print-service-plugin.js';
import { principalSessionMinterOf } from '../../../services/service-print/src/principal-session.js';
import {
  PrintService,
  type IPrintService,
  type PrintEngine,
} from '../../../services/service-print/src/print-service.js';
import type { IAuthService, IDataEngine } from '@objectstack/spec/contracts';

const SYS = { isSystem: true } as const;
const PAGE = 'showcase_invoice_document';
const PDF = Buffer.from('%PDF-1.4\n% print-service dogfood\n%%EOF\n');
const PRINT_ENV = ['OS_PRINT_CHROMIUM_PATH', 'OS_PRINT_BROWSER_ENDPOINT', 'OS_PRINT_CONSOLE_URL'];

/** The grant an app ships to let members attach files: `sys_attachment` only, nothing on `sys_file`. */
const attacherSet = PermissionSetSchema.parse({
  name: 'print_dogfood_attacher',
  label: 'Print dogfood: attach files',
  objects: { sys_attachment: { allowRead: true, allowCreate: true } },
});

interface Refusal {
  code: unknown;
  status: unknown;
}

/** How many `sys_file` and `sys_attachment` rows exist: a print changes neither. */
async function storedRows(ql: IDataEngine): Promise<{ files: number; attachments: number }> {
  return {
    files: (await ql.find('sys_file', {}, { context: SYS })).length,
    attachments: (await ql.find('sys_attachment', {}, { context: SYS })).length,
  };
}

async function refusalOf(p: Promise<unknown>): Promise<Refusal> {
  try {
    await p;
  } catch (err) {
    return { code: (err as Refusal).code, status: (err as Refusal).status };
  }
  throw new Error('expected a refusal, the call resolved');
}

describe('print service on a real showcase boot', () => {
  let stack: VerifyStack;
  let rootDir: string;
  let ql: IDataEngine;
  let plugin: IPrintService;
  let service: PrintService;
  const saved: Record<string, string | undefined> = {};
  const revoke = vi.fn(async () => undefined);
  const mint = vi.fn(async () => ({
    token: 'stand-in-token',
    cookie: { name: 'stand-in', value: 'stand-in-cookie', path: '/', httpOnly: true, secure: false },
    revoke,
  }));
  const renderPdf = vi.fn(async () => PDF);
  let memberToken: string;
  let attacherToken: string;
  let attacherInvoice: string;
  let auditorToken: string;
  let adminToken: string;
  let memberEmail: string;
  let ownInvoice: string;
  let othersInvoice: string;

  beforeAll(async () => {
    for (const k of PRINT_ENV) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    rootDir = mkdtempSync(join(tmpdir(), 'print-dogfood-'));
    stack = await bootShowcase({
      // The showcase's own composition (`appSecurityPluginOptions`, what the
      // harness passes by default), plus the attach grant above.
      security: new SecurityPlugin({
        ...appSecurityPluginOptions(showcaseStack),
        defaultPermissionSets: [...securityDefaultPermissionSets, attacherSet],
      }),
      extraPlugins: [
        new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false }),
        new AuditPlugin(),
        new PrintServicePlugin(),
      ],
    });
    ql = stack.kernel.getService<IDataEngine>('objectql');
    plugin = stack.kernel.getService<IPrintService>('print');

    memberEmail = 'print-member@dogfood.test';
    memberToken = await stack.signUp(memberEmail);
    // The app's own `showcase_contributor`: invoice read scoped to the
    // caller's own rows (`owner == current_user.email`).
    const member = await ql.findOne('sys_user', { where: { email: memberEmail } }, { context: SYS });
    await ql.insert('sys_user_permission_set', { user_id: member!.id, permission_set: 'showcase_contributor' }, { context: SYS });
    adminToken = await stack.signIn();
    // The member who may attach files: the contributor's set and the attach grant.
    const attacherEmail = 'print-attacher@dogfood.test';
    attacherToken = await stack.signUp(attacherEmail);
    const attacher = await ql.findOne('sys_user', { where: { email: attacherEmail } }, { context: SYS });
    for (const permission_set of ['showcase_contributor', attacherSet.name]) {
      await ql.insert('sys_user_permission_set', { user_id: attacher!.id, permission_set }, { context: SYS });
    }
    // A reader who may read every invoice and edit none: the app's own `showcase_auditor`.
    const auditorEmail = 'print-auditor@dogfood.test';
    auditorToken = await stack.signUp(auditorEmail);
    const auditor = await ql.findOne('sys_user', { where: { email: auditorEmail } }, { context: SYS });
    await ql.insert('sys_user_permission_set', { user_id: auditor!.id, permission_set: 'showcase_auditor' }, { context: SYS });
    // Two invoices cloned from a seeded one, differing only in who owns them.
    const [seeded] = await ql.find('showcase_invoice', { limit: 1 }, { context: SYS });
    const invoice = (name: string, owner: string) =>
      ql.insert('showcase_invoice', { name, owner, account: seeded.account, status: 'draft' }, { context: SYS });
    ownInvoice = String((await invoice('INV-PRINT-OWN', memberEmail)).id);
    othersInvoice = String((await invoice('INV-PRINT-OTHER', 'someone-else@dogfood.test')).id);
    attacherInvoice = String((await invoice('INV-PRINT-ATTACHER', attacherEmail)).id);

    service = new PrintService({
      placement: {
        state: 'configured',
        resolved: { placement: 'local', target: '/stand-in/chromium', consoleUrl: 'http://127.0.0.1:1/_console' },
      },
      driver: { placement: 'local', probe: async () => ({ version: 'stand-in' }), renderPdf },
      getEngine: () => stack.kernel.getService<PrintEngine>('objectql'),
      getMinter: () => ({ mint }),
    });
    await service.probe();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    rmSync(rootDir, { recursive: true, force: true });
    for (const k of PRINT_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  const request = (recordId: string, page = PAGE, object = 'showcase_invoice') => ({
    app: 'showcase',
    object,
    recordId,
    page,
  });

  describe('the plugin as composed, with no engine configured', () => {
    it('registers the print service and reports it unconfigured', () => {
      expect(plugin.status()).toMatchObject({ state: 'unconfigured', placement: null });
    });

    it('refuses a print 503 for a signed-in user, and 403 for the system context first', async () => {
      const ctx = await stack.contextFor(memberToken);
      expect(await refusalOf(plugin.printRecordToPdf(request(ownInvoice), ctx))).toEqual({
        code: 'SERVICE_UNAVAILABLE',
        status: 503,
      });
      expect(await refusalOf(plugin.printRecordToPdf(request(ownInvoice), SYS))).toEqual({
        code: 'PERMISSION_DENIED',
        status: 403,
      });
    });
  });

  describe('the service over the real kernel services', () => {
    it('is ready once the metadata and data services are found', () => {
      expect(service.status()).toMatchObject({ state: 'ready' });
    });

    it('an unknown page: RESOURCE_NOT_FOUND / 404', async () => {
      const ctx = await stack.contextFor(memberToken);
      expect(await refusalOf(service.printRecordToPdf(request(ownInvoice, 'showcase_no_such_page'), ctx))).toEqual({
        code: 'RESOURCE_NOT_FOUND',
        status: 404,
      });
    });

    it('a record page that does not declare print: VALIDATION_ERROR / 400', async () => {
      const ctx = await stack.contextFor(memberToken);
      const [task] = await ql.find('showcase_task', { limit: 1 }, { context: SYS });
      expect(
        await refusalOf(service.printRecordToPdf(request(String(task.id), 'showcase_task_detail', 'showcase_task'), ctx)),
      ).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('another user’s invoice, hidden by RLS from the caller: RECORD_NOT_FOUND / 404', async () => {
      const ctx = await stack.contextFor(memberToken);
      // Control: the caller-scoped read really does not see it, and the system does.
      expect(await ql.findOne('showcase_invoice', { where: { id: othersInvoice } }, { context: ctx })).toBeNull();
      expect(await ql.findOne('showcase_invoice', { where: { id: othersInvoice } }, { context: SYS })).not.toBeNull();
      mint.mockClear();
      renderPdf.mockClear();
      expect(await refusalOf(service.printRecordToPdf(request(othersInvoice), ctx))).toEqual({
        code: 'RECORD_NOT_FOUND',
        status: 404,
      });
      expect(mint).not.toHaveBeenCalled();
      expect(renderPdf).not.toHaveBeenCalled();
    });

    it('a reader who can read the invoice but may not edit it prints it: read access is the whole permission', async () => {
      const ctx = await stack.contextFor(auditorToken);
      // Controls: the auditor really reads the invoice, and really may not edit it.
      expect(await ql.findOne('showcase_invoice', { where: { id: ownInvoice } }, { context: ctx })).not.toBeNull();
      // (the edit is refused or reaches no row: either way the invoice is unchanged).
      await ql.update('showcase_invoice', { id: ownInvoice, name: 'INV-PRINT-OWN-EDITED' }, { context: ctx }).catch(() => undefined);
      expect((await ql.findOne('showcase_invoice', { where: { id: ownInvoice } }, { context: SYS }))?.name).toBe('INV-PRINT-OWN');
      const before = await storedRows(ql);
      mint.mockClear();
      renderPdf.mockClear();
      const out = await service.printRecordToPdf(request(ownInvoice), ctx);
      expect(Buffer.from(out.pdf).equals(PDF)).toBe(true);
      expect(out).toMatchObject({ size: PDF.byteLength, filename: 'INV-PRINT-OWN.pdf', contentType: 'application/pdf' });
      expect(mint).toHaveBeenCalledWith(ctx, 60);
      expect(renderPdf).toHaveBeenCalledTimes(1);
      expect(await storedRows(ql)).toEqual(before);
    });

    it('hands the PDF back under the invoice’s display name and writes no sys_file and no sys_attachment', async () => {
      const ctx = await stack.contextFor(adminToken);
      const before = await storedRows(ql);
      mint.mockClear();
      revoke.mockClear();
      const out = await service.printRecordToPdf(request(ownInvoice), ctx);
      expect(mint).toHaveBeenCalledWith(ctx, 60);
      expect(renderPdf).toHaveBeenCalledWith(
        expect.objectContaining({ url: `http://127.0.0.1:1/_console/apps/showcase/showcase_invoice/record/${ownInvoice}` }),
      );
      expect(revoke).toHaveBeenCalledTimes(1);
      // No filename in the request: the PDF is named from the invoice's display name (ADR-0079), its number.
      expect(out).toMatchObject({ size: PDF.byteLength, filename: 'INV-PRINT-OWN.pdf', contentType: 'application/pdf' });
      expect(Buffer.from(out.pdf).equals(PDF)).toBe(true);
      expect(out).not.toHaveProperty('attachmentId');
      expect(out).not.toHaveProperty('fileId');
      expect(await storedRows(ql)).toEqual(before);
      expect(
        await ql.find('sys_attachment', { where: { parent_object: 'showcase_invoice', parent_id: ownInvoice } }, { context: SYS }),
      ).toEqual([]);
    });

    it('two prints of the same invoice answer the same name and still write nothing', async () => {
      const ctx = await stack.contextFor(adminToken);
      const before = await storedRows(ql);
      const first = await service.printRecordToPdf(request(ownInvoice), ctx);
      const second = await service.printRecordToPdf(request(ownInvoice), ctx);
      expect(second.filename).toBe(first.filename);
      expect(await storedRows(ql)).toEqual(before);
    });

    it('a member who may attach files prints their own invoice: the grant goes unused, nothing is written', async () => {
      const ctx = await stack.contextFor(attacherToken);
      // Preconditions: the member reads their invoice, and is refused a read of `sys_file`.
      expect(await ql.findOne('showcase_invoice', { where: { id: attacherInvoice } }, { context: ctx })).not.toBeNull();
      expect(await refusalOf(ql.find('sys_file', { limit: 1 }, { context: ctx }))).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
      const before = await storedRows(ql);
      const out = await service.printRecordToPdf(request(attacherInvoice), ctx);
      expect(out.filename).toBe('INV-PRINT-ATTACHER.pdf');
      expect(await storedRows(ql)).toEqual(before);
    });

    it('control: the stored-row count sees a sys_file and a sys_attachment written on this boot, so each "nothing is written" above is a reading', async () => {
      // Every print above asserts `storedRows` unchanged. That holds trivially
      // for a count that cannot see a write, so the count is shown to move when
      // a file and its attachment are written, as the upload doors write them.
      const ctx = await stack.contextFor(attacherToken);
      const before = await storedRows(ql);
      const fileId = 'print_dogfood_control_file';
      await ql.insert('sys_file', {
        id: fileId, key: `attachments/${fileId}/own.pdf`, name: 'own.pdf', mime_type: 'application/pdf', size: PDF.byteLength,
        scope: 'attachments', acl: 'private', status: 'committed', owner_id: ctx.userId,
        ...(ctx.tenantId ? { organization_id: ctx.tenantId } : {}),
      }, { context: SYS });
      const attachment = await ql.insert(
        'sys_attachment',
        { parent_object: 'showcase_invoice', parent_id: attacherInvoice, file_id: fileId, file_name: 'own.pdf' },
        { context: SYS },
      );
      expect(await storedRows(ql)).toEqual({ files: before.files + 1, attachments: before.attachments + 1 });
      await ql.delete('sys_attachment', { where: { id: (attachment as { id: unknown }).id }, context: SYS });
      await ql.delete('sys_file', { where: { id: fileId }, context: SYS });
      expect(await storedRows(ql)).toEqual(before);
    });

    it('with the real auth mint: the render loads as the caller, and the session is gone once the print returns', async () => {
      const ctx = await stack.contextFor(adminToken);
      const minter = principalSessionMinterOf(stack.kernel.getService<IAuthService>('auth'));
      expect(minter, 'the auth service implements IAuthService.mintPrincipalSession').toBeDefined();
      const asSession = (cookie: { name: string; value: string }) =>
        stack.raw('/api/v1/auth/get-session', { headers: { cookie: `${cookie.name}=${cookie.value}` } });
      let seenCookie: { name: string; value: string } | undefined;
      let duringRender: unknown;
      const real = new PrintService({
        placement: {
          state: 'configured',
          resolved: { placement: 'local', target: '/stand-in/chromium', consoleUrl: 'http://127.0.0.1:1/_console' },
        },
        driver: {
          placement: 'local',
          probe: async () => ({ version: 'stand-in' }),
          renderPdf: async ({ cookie }) => {
            seenCookie = cookie;
            duringRender = await (await asSession(cookie)).json();
            return PDF;
          },
        },
        getEngine: () => stack.kernel.getService<PrintEngine>('objectql'),
        getMinter: () => minter,
      });
      await real.probe();
      await real.printRecordToPdf(request(ownInvoice), ctx);
      expect((duringRender as { user?: { id?: string } } | null)?.user?.id).toBe(ctx.userId);
      const after = await asSession(seenCookie!);
      expect([after.status, ((await after.json()) as { error?: { code?: string } }).error?.code]).toEqual([401, 'UNAUTHENTICATED']);
    });
  });
});
