// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20338] THE census of the doors in `rest-server.ts` that read a PENDING
 * draft — so the next one cannot arrive ungated.
 *
 * ## The rule it holds
 *
 * A door that asks the protocol for draft content asks `mayReadPendingDrafts`
 * first — the one predicate `GET /meta/_drafts` has always asked
 * (`isObjectSchemaMaskExempt`) — and answers a caller it does not admit what it
 * answers without the draft switch: the published version, or its own absence.
 * The four doors that broke the rule until this card are pinned on the real
 * stack in `meta-draft-read-builder-gate.test.ts`; this file makes a FIFTH a
 * red PR instead of a finding.
 *
 * ## What it counts
 *
 * It walks the file's AST for every draft switch: a comparison against the
 * literal `'draft'`, a `.previewDrafts` read, and a `.listDrafts` reference.
 * [#29814] It also counts the layered read's `withDraft` option, keyed by its
 * name. Each is keyed `<route> » <text>` (the registration's `method` and `path`,
 * else the named function around it — never a line number, this file is edited
 * several times a day) and must be LEDGERED below as one of:
 *
 *  - `read` — a read door's draft switch. It must carry its admission in its
 *    own declaration (`const previewDrafts = … && mayReadPendingDrafts(ctx)`),
 *    so no later branch can re-derive the switch past the gate. (The item read
 *    used to parse `?state=` twice; the second parse is gone for that reason.)
 *  - `listing` — `GET /meta/_drafts`, which lists drafts and nothing else, so it
 *    refuses (403) rather than falling back: it must sit behind an earlier
 *    `if (!mayReadPendingDrafts(…))` in an enclosing block.
 *  - `write` — a write door's own draft mode, admitted by the write-capability
 *    gate (`metaSaveVerdict`), which it answers before this switch is read.
 *
 * Spellings it cannot see — a switch read under another name, a draft asked
 * for by a spread of the raw query — are review questions, not rows; the
 * behaviour pins are what hold the doors it names.
 *
 * [#22141] `PUT /meta/:type/:name?mode=draft` — a `write` switch — is no row
 * here because it is no longer read in this file: the door asks
 * `metaSaveRequestOptions` (`meta-save-request.ts`), the one mapping the
 * runtime dispatcher's `/meta` door asks too, after its write-capability gate.
 * Its behaviour is held by `meta-compound-save-mode-parity.test.ts` and by both
 * doors' rows in `packages/runtime/src/domains/meta-save-preconditions-parity.test.ts`.
 *
 * [#23050 slice 3] The walk covers every file on THE list of the files
 * `RestServer`'s registrars live in (`rest-server-registrar-files.ts`), not
 * `rest-server.ts` alone: the split moves registrar bodies into modules of
 * their own, and a door that reads a draft is no less a door there. A site's
 * key names its route or function, never its file, so the ledger is the same
 * ledger. The node helpers below read each node's OWN source file for that
 * reason. The census's first case holds its sum: the sites found are the ledgered ones.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { REST_SERVER_REGISTRAR_FILES } from './rest-server-registrar-files.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE_FILE = 'rest-server.ts';
const sf = ts.createSourceFile(
    SOURCE_FILE, readFileSync(resolve(HERE, SOURCE_FILE), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS,
);
const SOURCE_FILES: readonly ts.SourceFile[] = REST_SERVER_REGISTRAR_FILES.map((file) => (file === SOURCE_FILE ? sf
    : ts.createSourceFile(file, readFileSync(resolve(HERE, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)));

const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim();
const unquote = (text: string): string => text.replace(/^[`'"]|[`'"]$/g, '');

function propertyInitializer(literal: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
    for (const property of literal.properties) {
        if (ts.isPropertyAssignment(property) && property.name.getText() === name) return property.initializer;
    }
    return undefined;
}

/** The route registration (`{ method, path, handler }`) or named function around a site. */
function anchorOf(node: ts.Node): string {
    for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
        if (ts.isObjectLiteralExpression(at)) {
            const method = propertyInitializer(at, 'method');
            const path = propertyInitializer(at, 'path');
            if (method && path && propertyInitializer(at, 'handler')) {
                return `${unquote(method.getText())} ${unquote(path.getText())}`;
            }
        }
        if ((ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at)) && at.name) {
            return `${ts.isFunctionDeclaration(at) ? 'function' : 'method'} ${at.name.getText()}`;
        }
    }
    return 'module scope';
}

const isDraftSite = (n: ts.Node): boolean =>
    (ts.isBinaryExpression(n)
        && (n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken)
        && [n.left, n.right].some((side) => ts.isStringLiteral(side) && side.text === 'draft'))
    || (ts.isPropertyAccessExpression(n) && ['previewDrafts', 'listDrafts'].includes(n.name.text))
    // [#29814] The layered read's draft option, `{ withDraft: … }`, keyed by its name.
    || (ts.isIdentifier(n) && n.text === 'withDraft' && ts.isPropertyAssignment(n.parent) && n.parent.name === n);

const isAdmission = (n: ts.Node): boolean =>
    ts.isCallExpression(n) && n.expression.getText() === 'mayReadPendingDrafts';

function contains(root: ts.Node, pred: (n: ts.Node) => boolean): boolean {
    let hit = false;
    const walk = (n: ts.Node): void => {
        if (hit) return;
        if (pred(n)) { hit = true; return; }
        ts.forEachChild(n, walk);
    };
    walk(root);
    return hit;
}

/** Admitted in its own declaration. */
function admittedInDeclaration(site: ts.Node): boolean {
    for (let at: ts.Node | undefined = site.parent; at; at = at.parent) {
        if (ts.isVariableDeclaration(at)) return at.initializer ? contains(at.initializer, isAdmission) : false;
        if (ts.isStatement(at)) return false;
    }
    return false;
}

/** Behind an earlier `if (!mayReadPendingDrafts(…))` in an enclosing block. */
function behindRefusal(site: ts.Node): boolean {
    for (let child: ts.Node = site, at = site.parent; at; child = at, at = at.parent) {
        if (!ts.isBlock(at)) continue;
        const before = at.statements.filter((s) => s.end <= child.getStart());
        if (before.some((s) => ts.isIfStatement(s)
            && ts.isPrefixUnaryExpression(s.expression) && s.expression.operator === ts.SyntaxKind.ExclamationToken
            && isAdmission(s.expression.operand))) return true;
    }
    return false;
}

interface Site { readonly key: string; readonly node: ts.Node; readonly file: string; readonly line: number }
const SITES: Site[] = [];
for (const file of SOURCE_FILES) {
    const visit = (n: ts.Node): void => {
        if (isDraftSite(n)) {
            SITES.push({
                key: `${anchorOf(n)} » ${collapse(n.getText(file))}`,
                node: n,
                file: file.fileName,
                line: file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1,
            });
        }
        ts.forEachChild(n, visit);
    };
    visit(file);
}

// ─────────────────────────────────────────────────────────────────────────────
// The ledger — every draft switch in `rest-server.ts`, classified
// ─────────────────────────────────────────────────────────────────────────────

type Disposition = 'read' | 'listing' | 'write';
interface LedgerRow { readonly site: string; readonly disposition: Disposition; readonly door: string; readonly count?: number }

const LEDGER: readonly LedgerRow[] = [
    {
        site: "GET ${metaPath}/_drafts » (p as any).listDrafts",
        disposition: 'listing',
        door: 'GET /meta/_drafts — the 501 probe and the listing itself, both behind the 403',
        count: 2,
    },
    {
        site: "GET ${metaPath}/:type » req.query.preview.toLowerCase() === 'draft'",
        disposition: 'read',
        door: 'GET /meta/:type?preview=draft — the draft overlay on the list',
    },
    {
        site: "GET ${metaPath}/:type/:name » req.query.state.toLowerCase() === 'draft'",
        disposition: 'read',
        door: 'GET /meta/:type/:name?state=draft — the pending draft row',
    },
    {
        site: "GET ${metaPath}/:type/:name » req.query.preview.toLowerCase() === 'draft'",
        disposition: 'read',
        door: 'GET /meta/:type/:name?preview=draft — the draft overlaid on the active item',
    },
    {
        site: "DELETE ${metaPath}/:type/:name » req.query.state.toLowerCase() === 'draft'",
        disposition: 'write',
        door: 'DELETE /meta/:type/:name?state=draft — DISCARDS a draft; admitted by the write-capability gate first',
    },
    {
        site: 'method serveMetaItemLayered » withDraft',
        disposition: 'read',
        door: 'GET /meta/:type/:name/layers (and the deprecated ?layers=) — the pending draft layer',
    },
    {
        // [#32200] Both analytics switches moved, unchanged and still admitted in
        // one declaration, into the per-body judgment the single door and the
        // batch door share (`answerDatasetQuery`), so their key names that
        // function now. One judgment, so still two switches, not four.
        site: 'function answerDatasetQuery » body.previewDrafts',
        disposition: 'read',
        door: 'POST /analytics/dataset/query (and each query of /batch) previewDrafts — the draft dataset and the pending seed draft\'s rows',
    },
    {
        // [#42057] Matched in any case now, as the `/meta` reads match it.
        site: "function answerDatasetQuery » req.query.preview.toLowerCase() === 'draft'",
        disposition: 'read',
        door: 'POST /analytics/dataset/query?preview=draft (and /batch?preview=draft) — the same switch, spelled on the query',
    },
    {
        // [#39566, ruling 7407899642] The email-template preview door: the
        // pending draft of each locale member, handed to the mail service's
        // render (`RenderTemplateInput.previewDrafts`), never to a send.
        site: 'POST ${basePath}/email/render » body.previewDrafts',
        disposition: 'read',
        door: 'POST /email/render previewDrafts — the email template\'s pending draft, rendered by the send-time renderer',
    },
];

// ─────────────────────────────────────────────────────────────────────────────

describe('[#20338] census: every draft switch in rest-server.ts is ledgered', () => {
    it('the sites found are exactly the ledgered ones', () => {
        const found = SITES.map((s) => s.key).sort();
        const declared = LEDGER.flatMap((r) => Array<string>(r.count ?? 1).fill(r.site)).sort();
        expect(
            found,
            'a draft switch this ledger does not name: a door that reads a pending draft asks mayReadPendingDrafts first, '
            + 'answers a caller it does not admit the published version (or its own absence), is pinned in '
            + 'meta-draft-read-builder-gate.test.ts, and is ledgered here',
        ).toEqual(declared);
    });

    it('every read switch carries its admission in its own declaration', () => {
        for (const site of SITES) {
            const row = LEDGER.find((r) => r.site === site.key);
            if (row?.disposition !== 'read') continue;
            expect(admittedInDeclaration(site.node), `${site.file}:${site.line} ${row.door}`).toBe(true);
        }
    });

    it('the listing sits behind its refusal', () => {
        const listing = SITES.filter((s) => LEDGER.find((r) => r.site === s.key)?.disposition === 'listing');
        expect(listing.length).toBeGreaterThan(0);
        for (const site of listing) expect(behindRefusal(site.node), `${site.file}:${site.line}`).toBe(true);
    });

    it('mayReadPendingDrafts is a bare delegation to isObjectSchemaMaskExempt — the one predicate, never a second rule', () => {
        const fns = sf.statements.filter(
            (s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === 'mayReadPendingDrafts',
        );
        expect(fns).toHaveLength(1);
        const [param] = fns[0].parameters;
        expect(collapse(fns[0].body?.statements.map((s) => s.getText(sf)).join(' ') ?? ''))
            .toBe(`return isObjectSchemaMaskExempt(${param.name.getText(sf)});`);
    });

    it('[#23050 slice 3] walks every file on the registrar list', () => {
        // A module added to the list makes this re-read its number rather than
        // widening unnoticed. 8 switches, all in `rest-server.ts` (the `/meta`
        // and analytics doors); the data-action, batch and approval bodies read
        // no draft. [#23050 slice 4] Nor do the two record-sharing bodies
        // (`sharing-routes.ts`): 8 = 8 + 0 + 0 + 0 + 0, length 4 → 5.
        // [#23050 slice 5] The analytics door's two switches (`body.previewDrafts`
        // and `req.query?.preview === 'draft'`, admitted in one declaration)
        // moved with its body to `analytics-routes.ts`. A key names its route,
        // never its file, so no ledger row changed: 8 = 6 + 0 + 0 + 0 + 0 + 2,
        // length 5 → 6. [#23050 slice 6] The two security bodies
        // (`security-routes.ts`) read no draft: 8 = 6 + 0 + 0 + 0 + 0 + 2 + 0,
        // length 6 → 7. [#23050 slice 7] Nor do the discovery and OpenAPI bodies
        // (`discovery-routes.ts`): 8 = 6 + 0 + 0 + 0 + 0 + 2 + 0 + 0, length 7 → 8.
        // [#23050 slice 8] Nor does the email send body (`email-routes.ts`):
        // 8 = 6 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0, length 8 → 9. [#23050 slice 9]
        // Nor does the global search body (`search-routes.ts`):
        // 8 = 6 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0 + 0, length 9 → 10.
        // [#23050 slice 10] Nor does the UI view body (`ui-routes.ts`):
        // 8 = 6 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0 + 0 + 0, length 10 → 11.
        // [#23050 slice 11] Nor do the public form doors (`form-routes.ts`): they
        // read the environment's view and object lists, never a draft:
        // 8 = 6 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0 + 0 + 0 + 0, length 11 → 12.
        // [#23050 slice 12] Nor do the six CRUD doors (`crud-routes.ts`): they
        // read and write records, never a draft:
        // 8 = 6 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0 + 0 + 0 + 0 + 0, length 12 → 13.
        // [#23050 slice 13a] The first three `/meta` groups moved to
        // `meta-collection-routes.ts` with three of `rest-server.ts`' six switches:
        // the `_drafts` door's two (the 501 probe and the listing) and the
        // per-type list's `?preview=draft`. A key names its route, never its file,
        // so no ledger row changed:
        // 8 = 3 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 3, length 13 → 14.
        // [#23050 slice 13b] The per-item reads moved to `meta-item-read-routes.ts`
        // with two more: the item read's `?state=draft` and `?preview=draft`. Keys
        // name the route, so again no ledger row changed:
        // 8 = 1 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 3 + 2, length 14 → 15.
        // [#23050 slice 13c] The per-item writes moved to `meta-item-write-routes.ts`
        // with the last one `rest-server.ts` held: the reset's `?state=draft` (a
        // `write` row). Its key names the route, so again no ledger row changed:
        // 8 = 0 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 3 + 2 + 1, length 15 → 16.
        // [#23050 slice 13d] The history family moved to `meta-item-history-routes.ts`
        // carrying no draft switch: none of its five doors reads one, so no ledger row
        // changed:
        // 8 = 0 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 3 + 2 + 1 + 0, length 16 → 17.
        // [#23050 slice 13e] The object state-machine read moved to
        // `meta-object-state-routes.ts`, and the published read to
        // `meta-item-history-routes.ts`, carrying no draft switch: neither door reads
        // one, so no ledger row changed:
        // 8 = 0 + 0 + 0 + 0 + 0 + 2 + 0 + 0 + 0 + 0 + 0 + 0 + 0 + 3 + 2 + 1 + 0 + 0, length 17 → 18.
        // [#26433] Neither the list's length nor the sum is pinned here any more: the
        // list is the authority on the files, and the first case's ledger equality
        // holds the sum.
        expect(REST_SERVER_REGISTRAR_FILES.length).toBeGreaterThan(0);
        expect(SOURCE_FILES.map((file) => file.fileName)).toEqual([...REST_SERVER_REGISTRAR_FILES]);
    });
});
