// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { afterAll, describe, it, expect } from 'vitest';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EmailTemplateDefinitionSchema } from '@objectstack/spec/system';
import { FormSchema, ViewSchema } from '@objectstack/spec/ui';
import {
  authorWarnedProperties,
  lintLivenessProperties,
  LIVENESS_DEAD_PROPERTY,
  LIVENESS_EXPERIMENTAL_PROPERTY,
  LIVENESS_LEDGER_UNREADABLE,
  LIVENESS_LIVE_ELSEWHERE_PROPERTY,
  // #10262 test seam — package-internal (not re-exported by `src/index.ts`, not
  // in the package's `exports` map). See the block below `getNested` in the
  // source for why this ONE property is tested off the ledger.
  checkItemAgainstWarnMap,
  getNested,
  // #14057 coverage seam — the statuses the shipped ledgers actually carry, so
  // the coverage pin below is derived from the ledgers rather than hand-listed.
  shippedLedgerStatuses,
  // #26146 — the same census against a ledger directory the test controls.
  ledgerStatusesIn,
  // #19268/#19276 walk seam — package-internal, same posture as the two above
  // (module exports; `src/index.ts` re-exports neither, and the package's
  // `exports` map publishes only `.` and `./runtime`). The rule against a
  // ledger directory the test controls, and the resolver that finds the real
  // one to copy.
  lintLivenessPropertiesFromLedgerDir,
  resolveLivenessDir,
} from './lint-liveness-properties.js';
import { explainRule } from './rule-explanations.js';

/**
 * These run against the REAL ledgers shipped by `@objectstack/spec` (the same
 * files the gate enforces), so they double as a contract test: if an
 * `authorWarn` annotation is removed from a still-dead prop (e.g. tool
 * `permissions`, flow `nodes.outputSchema`), the matching assertion fails.
 */

const objStack = (obj: Record<string, unknown>) => ({ objects: [{ name: 'widget', ...obj }] });
const paths = (findings: { message: string }[]) => findings.map((f) => f.message);

/**
 * The shipped `translation` ledger warns on no group since `flows` went `live`
 * (both halves read by the console's screen-flow runner), so every pin below
 * that needs a WARNED translation group plants one: a copy of the shipped
 * ledger directory whose `translation.json` gains a single synthetic
 * `planned` + `authorWarn` group row, read through the same
 * `lintLivenessPropertiesFromLedgerDir` seam the synthetic `field` ledger
 * further down uses. What those pins hold is the locale-keyed WALK and the
 * planned verdict's wording, not any shipped verdict; the shipped `flows` row
 * is pinned SILENT on the real ledger beside them.
 */
const SYNTH_WARNED_GROUP = 'synthWarnedGroup';
const SYNTH_WARNED_GROUP_HINT = 'synthetic — this group row exists only in a test ledger directory';
const synthWarnedGroup = { probe: { label: '探针' } };
const plantedTranslationLedgerDir = () => ledgerDirWith((dir) => {
  const ledger = JSON.parse(readFileSync(join(dir, 'translation.json'), 'utf8'));
  ledger.props[SYNTH_WARNED_GROUP] = {
    status: 'planned',
    authorWarn: true,
    authorHint: SYNTH_WARNED_GROUP_HINT,
  };
  writeLedger(dir, 'translation', ledger);
});
const lintWithPlantedGroup = (stack: Record<string, unknown>) =>
  lintLivenessPropertiesFromLedgerDir(plantedTranslationLedgerDir(), stack);
/** The rule id of the finding about `path`, or `undefined` when the rule said nothing about it. */
const ruleOf = (findings: { message: string; rule: string }[], path: string) =>
  findings.find((f) => f.message.includes(`sets \`${path}\``))?.rule;

describe('lintLivenessProperties', () => {
  // NOTE: as of #2377 the object- and field-level dead+authorWarn surface is
  // empty (enforce-or-remove complete for those types), so the positive-warn
  // assertions here run against still-dead props of OTHER governed types
  // (flow.nodes.outputSchema, tool.permissions, agent.memory). The object/field
  // WALKER is still exercised by the silent-clean and default-on-suppression
  // cases below.

  it('does NOT warn on a default-on flag the author left alone (enable.searchable: true)', () => {
    const findings = lintLivenessProperties(objStack({ enable: { searchable: true } }));
    expect(paths(findings).some((m) => m.includes('enable.searchable'))).toBe(false);
  });

  // #2707/#2727: every ObjectCapabilities flag is now LIVE (opt-out
  // writer/UI gates, the History-tab master switch, the opt-in Attachments
  // gate) — authoring them must no longer warn.
  it('does NOT warn on the now-live capability flags (feeds/activities/trackHistory/files)', () => {
    const findings = lintLivenessProperties(
      objStack({ enable: { feeds: true, activities: true, trackHistory: true, files: true } }),
    );
    expect(paths(findings).some((m) => m.includes('enable.'))).toBe(false);
  });

  it('is silent for a clean object with only live properties', () => {
    const findings = lintLivenessProperties(
      objStack({
        label: 'Widget',
        enable: { apiEnabled: true },
        fields: [{ name: 'name', type: 'text', label: 'Name' }],
      }),
    );
    expect(findings).toEqual([]);
  });

  it('handles objects as a keyed record (not just arrays)', () => {
    // Record form ({ name: obj }) is walked like the array form — a clean object
    // in record form yields no findings and does not throw (no object-level
    // dead+authorWarn prop remains to assert a positive on, post-#2377).
    const findings = lintLivenessProperties({
      objects: { widget: { name: 'widget', label: 'Widget', enable: { apiEnabled: true } } },
    });
    expect(findings).toEqual([]);
  });

  it('returns [] on an empty / shapeless stack', () => {
    expect(lintLivenessProperties({})).toEqual([]);
    expect(lintLivenessProperties({ objects: [] })).toEqual([]);
  });

  // ── Coverage beyond object/field: flat stack collections ─────────────
  // The 2026-07 authorWarn pass marked misleading dead props on flows,
  // actions, agents, tools, datasets, permissions, and the object tenancy
  // block. These run against the REAL ledgers, so they double as contract
  // tests for those markings.

  // flow.errorHandling.fallbackNodeId and nodes[].outputSchema were REMOVED in
  // the #3896 close-out sweep: `retiredKey` tombstones refuse them at parse with
  // the prescription, so every door that parses (`os validate`, `os build`, the
  // runtime publish gate) stops before this rule runs. Their ledger rows keep
  // the `dead` verdict, and since #16094 (decision batch #60, option A) a `dead`
  // verdict warns without an `authorWarn` opt-in — so the rule, handed an
  // UNPARSED stack (`os lint` does not Zod-parse), grades them dead. Until
  // #16094 this pin asserted silence; the silence was the opt-in's, not the
  // tombstone's.
  //
  // #25767 (ADR-0087 D2 = A): these two were ≤16.x retirements, so their
  // tombstones aged out and left the shape, and their `dead` rows left the
  // ledger with them (a strict-removed key has no row — check:liveness calls a
  // left-behind row an ORPHAN). The rule therefore has nothing to grade them
  // by; the strict parse refuses them as unknown keys, with the protocol
  // upgrade guide link in the refusal. Pinned the other way round now, with a
  // still-`dead` row in the SAME call so a silent walk cannot pass it.
  it('flow keys retired at or below 16.x are no longer graded — their rows left with their tombstones (#25767)', () => {
    const findings = lintLivenessProperties({
      objects: [{ name: 'widget', externalSharingModel: 'read' }],
      flows: [{
        name: 'f1',
        errorHandling: { fallbackNodeId: 'n2' },
        nodes: [{ id: 'n2', outputSchema: { type: 'object' } }],
      }],
    });
    expect(findings.some((f) => f.message.includes('externalSharingModel'))).toBe(true);
    expect(ruleOf(findings, 'errorHandling.fallbackNodeId')).toBeUndefined();
    expect(ruleOf(findings, 'nodes.outputSchema')).toBeUndefined();
  });

  /** A mapping that declares `connectorSource.paging`, a drilled row the shipped ledger holds `live`. */
  const CONNECTOR_PAGING = {
    mappings: [{
      name: 'crm_account_pull',
      label: 'Account pull',
      sourceFormat: 'json',
      targetObject: 'crm_account',
      mode: 'upsert',
      fieldMapping: [{ source: 'id', target: 'external_id', transform: 'none' }],
      connectorSource: { connector: 'crm_api', action: 'request', paging: { style: 'none' } },
    }],
  };

  /**
   * The control of the silent pins below: the walk reaches a drilled row that is
   * `planned` + `authorWarn`. No drilled row of the shipped ledgers is one since
   * the pull's page reader made `connectorSource.paging` live (#32062), so the
   * control plants that verdict in a copy of the shipped ledgers and lints the
   * same stack through it.
   */
  const expectPlannedDrilledRowWarns = () => {
    const dir = ledgerDirWith((d) => {
      const ledger = JSON.parse(readFileSync(join(d, 'mapping.json'), 'utf8'));
      const paging = ledger.props.connectorSource.children.paging;
      Object.assign(paging, { status: 'planned', authorWarn: true, authorHint: 'synthetic: planned only in a test ledger directory' });
      writeLedger(d, 'mapping', ledger);
    });
    expect(ruleOf(lintLivenessPropertiesFromLedgerDir(dir, CONNECTOR_PAGING), 'connectorSource.paging')).toBe('liveness-planned-property');
  };

  // ADR-0153 D2 declared `connectorSource.paging` before the pull read it
  // (`planned` + `authorWarn`). The pull's page reader reads it now (#32062), so
  // authoring it draws nothing.
  it('no longer warns on a mapping that declares `connectorSource.paging` — live since the pull reads every page (#32062)', () => {
    expect(lintLivenessProperties(CONNECTOR_PAGING)).toEqual([]);
    expectPlannedDrilledRowWarns();
  });

  /** The fixture the control held before #39904: an app navigation entry that declares `dataSource`. */
  const NAV_DATA_SOURCE = {
    apps: [{
      name: 'crm',
      label: 'CRM',
      navigation: [{ id: 'accounts', type: 'object', label: 'Accounts', objectName: 'crm_account', dataSource: { provider: 'api', read: { url: '/api/v1/crm/summary' } } }],
    }],
  };

  // #24332 declared a navigation entry's `dataSource` before any console read
  // it (`planned` + `authorWarn`). The console's navigation gates now read it
  // (ui/packages/app-shell/src/hooks/useNavMemberGates.ts), and #39904 flipped
  // the row `live` and dropped the warning, so the SAME entry draws nothing.
  it('no longer warns on a navigation entry that declares `dataSource` — live since the console reads it (#39904)', () => {
    const findings = lintLivenessProperties(NAV_DATA_SOURCE);
    expect(ruleOf(findings, 'navigation.dataSource')).toBeUndefined();
    expect(findings.filter((f) => f.message.includes('dataSource'))).toEqual([]);
    // CONTROL: the same walk still warns on a drilled `planned` + authorWarn row.
    expectPlannedDrilledRowWarns();
  });

  // #29442 declared `flow.variables[].objectName` before any start door read
  // it (`planned` + `authorWarn`, pinned here as a warning). #29425 gave it its
  // reader, every door that starts a flow by name, and flipped the drilled row
  // to `live`, so the SAME input now draws nothing. Pinned through the SHIPPED
  // ledger and an array of variables, so the drill (`variables.objectName`)
  // and the array fan-out both have to hold.
  it('no longer warns on a flow input declared a record reference — live since the start doors read it (#29425)', () => {
    const findings = lintLivenessProperties({
      flows: [{
        name: 'close_account',
        variables: [
          { name: 'note', type: 'text', isInput: true },
          { name: 'accountId', type: 'text', isInput: true, objectName: 'crm_account' },
        ],
        nodes: [{ id: 'start', type: 'start' }],
      }],
    });
    expect(findings.filter((f) => f.message.includes('variables.objectName'))).toEqual([]);
    expect(ruleOf(findings, 'variables.objectName')).toBeUndefined();
    // The live siblings the drill graded stay silent too.
    for (const key of ['name', 'type', 'isInput', 'isOutput', 'defaultValue']) {
      expect(ruleOf(findings, `variables.${key}`), key).toBeUndefined();
    }
    // CONTROL: the same walk still warns on a drilled `planned` + authorWarn
    // row, so the silence above is this row's
    // verdict, not a walk that reaches nothing.
    expectPlannedDrilledRowWarns();
  });

  // #30259 declared `action.params[].widget` before any reader (`planned` +
  // `authorWarn`, pinned here as a warning). #30260 gave it its console reader
  // and flipped the drilled row to `live`, so the SAME param now draws nothing.
  // Pinned through the SHIPPED ledger and an array of params, so the drill
  // (`params.widget`) and the array fan-out both have to hold.
  it('no longer warns on an action param that names a widget — live since its console reader (#30260)', () => {
    const findings = lintLivenessProperties({
      actions: [{
        name: 'create_user',
        params: [
          { name: 'email', type: 'email', required: true },
          { name: 'permissionSet', type: 'text', widget: 'permission-ref' },
        ],
      }],
    });
    expect(findings.filter((f) => f.message.includes('params.widget'))).toEqual([]);
    expect(ruleOf(findings, 'params.widget')).toBeUndefined();
    // The live siblings the drill graded stay silent too.
    for (const key of ['name', 'type', 'required', 'options', 'helpText', 'carryOver']) {
      expect(ruleOf(findings, `params.${key}`), key).toBeUndefined();
    }
    // CONTROL: the same walk still warns on a drilled `planned` + authorWarn
    // row, so the silence above is the
    // widget row's verdict, not a walk that reaches nothing.
    expectPlannedDrilledRowWarns();
  });

  it('warns on an experimental prop with no authorWarn of its own (tool.outputSchema)', () => {
    // `experimental` warns implicitly — shouldWarn() treats a declared-but-
    // unenforced guarantee like an opted-in dead prop. Repointed from
    // action.undoable in #3714, which turned out to have two objectui readers,
    // and from agent.memory in #20274, which the cloud AI runtime enforces.
    const findings = lintLivenessProperties({ tools: [{ name: 't1', outputSchema: { type: 'object' } }] });
    const f = findings.find((x) => x.message.includes('`outputSchema`'));
    expect(f).toBeDefined();
    expect(f!.rule).toBe('liveness-experimental-property');
  });

  it('stays silent on action.undoable — live since #3714, not experimental', () => {
    // Regression guard for the OTHER failure direction: an understated ledger
    // entry warns "declared but NOT enforced" on a property that works, telling
    // authors (and AI) to skip a shipped feature.
    const findings = lintLivenessProperties({ actions: [{ name: 'a1', undoable: true }] });
    expect(paths(findings).some((m) => m.includes('`undoable`'))).toBe(false);
  });

  it('retired props leave the warn list with their ledger entries', () => {
    // tenancy.strategy/crossTenantAccess left this list after spec 15.0 (#2763):
    // the schema now REJECTS them (strict tenancy block), so the ledger entries
    // are gone and the live tenancy knobs must not warn.
    const tenancy = lintLivenessProperties(objStack({ tenancy: { enabled: true, tenantField: 'org_id' } }));
    expect(paths(tenancy).some((m) => m.includes('tenancy'))).toBe(false);

    // tool.permissions left with the #3896 close-out: the key was REMOVED from
    // ToolSchema (with category/active/builtIn), so enforcement moved a layer
    // down — the strict parse now rejects it with its prescription before any
    // lint could run, and the ledger entry this warn keyed on is gone. The
    // advisory warn's job is done by a hard error; warning again would be noise.
    const tool = lintLivenessProperties({ tools: [{ name: 't1', permissions: ['crm.admin'] }] });
    expect(paths(tool).some((m) => m.includes('`permissions`'))).toBe(false);

    // permission.contextVariables left this list with ADR-0105 D11: the prop was
    // REMOVED outright (enforce-or-remove), so its ledger entry is gone and the
    // lint no longer has anything to warn about.
    const perm = lintLivenessProperties({ permissions: [{ name: 'p1', contextVariables: { region: 'emea' } }] });
    expect(paths(perm).some((m) => m.includes('contextVariables'))).toBe(false);
  });

  it('stays silent on clean flat-collection items', () => {
    const findings = lintLivenessProperties({
      flows: [{ name: 'clean', nodes: [{ id: 'n1' }] }],
      actions: [{ name: 'clean' }],
      tools: [{ name: 'clean' }],
    });
    expect(findings).toEqual([]);
  });

  // ── view (#2998 Track B) ──────────────────────────────────────────────────

  // list.responsive / form.defaultSort were REMOVED by the #3896 close-out
  // sweep (tombstones refuse them at parse); their rows stay `dead`, so handed
  // an unparsed stack the rule grades them dead (#16094 — see the flow pin
  // above). form.data is the sweep's one CORRECTION: the removal attempt broke
  // the build — defineMetadataForm writes data.provider='schema' on every metadata
  // form — so its ledger entry flipped to live and it must stay silent.
  //
  // #25767: `list.responsive` / `form.defaultSort` were ≤16.x retirements, so
  // the tombstones and their rows are gone and the rule no longer grades them
  // (the strict parse refuses them as unknown keys). The 17.x list tombstones
  // (`filterableFields`, `pageName`, `tabs`) still carry `dead` rows, so one of
  // them is the positive this case keeps.
  //
  // [ADR-0159 D7] Protocol 19 refuses a form a view holds at parse, so the form
  // half rides as the `form` item it became under `forms:` (its `data` binding
  // lifted to `object`); the pin below holds the 18 spelling to its refusal.
  it('retired view keys are graded dead while their tombstone stands; the corrected live key stays silent', () => {
    const findings = lintLivenessProperties({
      views: [{
        object: 'task',
        list: { type: 'grid', responsive: { breakpoint: 'md' }, filterableFields: ['title'] },
      }],
      forms: [{
        name: 'task.form',
        object: 'task',
        type: 'wizard',
        sections: [{ fields: ['title'] }],
        defaultSort: [{ field: 'created_at' }],
      }],
    });
    expect(ruleOf(findings, 'list.filterableFields')).toBe(LIVENESS_DEAD_PROPERTY);
    expect(ruleOf(findings, 'list.responsive')).toBeUndefined();
    expect(ruleOf(findings, 'form.defaultSort')).toBeUndefined();
    expect(paths(findings).some((m) => m.includes('form.data'))).toBe(false);
  });

  // [ADR-0159 D7] The 18 spelling of the case above, the form held by the
  // view: the parse refuses it with a prescription naming `forms:`, and handed
  // an unparsed stack the rule grades the retired `form` member dead as a
  // whole (its row carries no children, so no `form.*` key is graded).
  it('a form held by the view is refused at parse, the prescription naming `forms:`; the rule grades the member dead', () => {
    const view = {
      object: 'task',
      list: { type: 'grid', columns: ['title'] },
      form: {
        type: 'wizard',
        sections: [{ fields: ['title'] }],
        data: { provider: 'object', object: 'task' },
        defaultSort: [{ field: 'created_at' }],
      },
    };
    const parsed = ViewSchema.safeParse(view);
    expect(parsed.success).toBe(false);
    const refusal = parsed.error?.issues.find((issue) => issue.path.join('.') === 'form');
    expect(refusal?.message, JSON.stringify(parsed.error?.issues)).toContain('forms:');
    const findings = lintLivenessProperties({ views: [view] });
    expect(ruleOf(findings, 'form')).toBe(LIVENESS_DEAD_PROPERTY);
    expect(ruleOf(findings, 'form.defaultSort')).toBeUndefined();
    expect(paths(findings).some((m) => m.includes('form.data'))).toBe(false);
  });

  // #38140: `subforms` left the form (ADR-0049). No form surface draws a
  // form's own child tables: a record's New and Edit forms take them from the
  // object's field groups, so the strict parse takes the key over at the
  // `forms:` door, with a prescription naming `relatedList`. The tombstone's
  // ledger row stays `dead`, and it is in the set this rule warns from. Since
  // `form` joined `TYPE_COLLECTIONS`, handed an unparsed stack the rule grades
  // the key dead on the form itself, and a form without the key lints clean.
  it('a form authoring `subforms` is refused at parse, the prescription naming `relatedList`; handed unparsed, the rule grades it dead', () => {
    const form = {
      name: 'task.intake',
      object: 'task',
      sections: [{ fields: ['title'] }],
      subforms: [{ childObject: 'task_line' }],
    };
    const parsed = FormSchema.safeParse(form);
    expect(parsed.success).toBe(false);
    const refusal = parsed.error?.issues.find((issue) => issue.path.join('.') === 'subforms');
    expect(refusal?.message, JSON.stringify(parsed.error?.issues)).toContain('relatedList');
    expect(authorWarnedProperties('form').has('subforms')).toBe(true);
    // Control on the same ledger: a live sibling key is not in the set.
    expect(authorWarnedProperties('form').has('sections')).toBe(false);
    const unparsed = lintLivenessProperties({ forms: [form] });
    expect(ruleOf(unparsed, 'subforms')).toBe(LIVENESS_DEAD_PROPERTY);
    expect(unparsed.find((f) => f.message.includes('`subforms`'))?.where).toBe("form 'task.intake'");
    const { subforms: _retired, ...withoutTheKey } = form;
    expect(FormSchema.safeParse(withoutTheKey).success).toBe(true);
    expect(lintLivenessProperties({ forms: [withoutTheKey] })).toEqual([]);
  });

  // The `form` ledger was governed and walked by nobody: `forms` was missing
  // from `TYPE_COLLECTIONS`, so every warned row in `form.json` warned no
  // author. A form item's ledger props are its TOP-LEVEL keys (a form view's
  // body is spread at the item's top level, no `config` wrapper), so the flat
  // walk is the shape. Both halves are pinned against the shipped ledger: every
  // warned row draws its finding on an unparsed form, and a parsed form draws
  // none — the resolved state a listed type with only tombstoned rows sits in.
  describe('stack `forms` is walked against the form ledger', () => {
    const formItem = (extra: Record<string, unknown> = {}) => ({
      name: 'task.intake',
      object: 'task',
      label: 'Task intake',
      type: 'simple',
      sections: [{ fields: ['title'] }],
      ...extra,
    });
    const warned = [...authorWarnedProperties('form')];
    // A value the walk counts as authored for any row shape (booleans only when true).
    const authoredValue = (path: string) => (path === 'splitResizable' ? true : path === 'subforms' ? [{ childObject: 'task_line' }] : 'x');

    it('the form ledger warns on top-level keys only — the flat walk reads them where they live', () => {
      // Anti-vacuity: the walk has warned rows to read today.
      expect(warned.length).toBeGreaterThan(0);
      expect(warned.filter((path) => path.includes('.'))).toEqual([]);
    });

    it.each(warned)('grades `%s` on an unparsed form, the finding naming the form', (path) => {
      const row = JSON.parse(readFileSync(join(shippedLedgerDir(), 'form.json'), 'utf8')).props[path];
      const findings = lintLivenessProperties({ forms: [formItem({ [path]: authoredValue(path) })] });
      const finding = findings.find((f) => f.message.includes(`sets \`${path}\``));
      // Every warned form row is a `dead` tombstone today; a row that moves to
      // another warning verdict re-subjects this case rather than passing it.
      expect(row.status).toBe('dead');
      expect(finding?.rule).toBe(LIVENESS_DEAD_PROPERTY);
      expect(finding?.where).toBe("form 'task.intake'");
      expect(finding?.message).toContain('this form property');
    });

    // Silence pin, with its witness in the SAME call: a dead form key on a
    // second form proves the form walk ran on this ledger load, so the parsed
    // form's silence is a reading and not a walk that never started.
    it('a parsed form draws no finding — in a call whose form walk demonstrably runs', () => {
      const parsed = FormSchema.parse(formItem()) as Record<string, unknown>;
      const findings = lintLivenessProperties({
        forms: [parsed, formItem({ name: 'task.witness', modalSize: 'lg' })],
      });
      expect(findings.map((f) => f.where)).toEqual(["form 'task.witness'"]);
      expect(ruleOf(findings, 'modalSize')).toBe(LIVENESS_DEAD_PROPERTY);
    });
  });

  // list.striped / list.bordered / list.virtualScroll left the surface with
  // the #7176 retirement (pass-through-only; keys REMOVED, the strict parse
  // refuses them). Their ledger rows are dead WITHOUT authorWarn, which kept
  // this rule silent until #16094 made the `dead` verdict warn on its own. At a
  // parsing door the tombstone's rejection still comes first; handed an
  // unparsed stack, the rule now grades them dead.
  //
  // #25767: the #7176 keys were 16.x retirements, so at 18 their tombstones
  // aged out and their rows left the ledger. Handed an unparsed stack the rule
  // now has no row for them; a parsing door refuses them as unknown keys. The
  // 17.x `list.pageName` tombstone in the same call is the anti-vacuity.
  it('the #7176 pass-through-only list keys are no longer graded — their rows left with their tombstones (#25767)', () => {
    const findings = lintLivenessProperties({
      views: [{
        object: 'task',
        list: { type: 'grid', striped: true, bordered: true, virtualScroll: true, pageName: 'tasks' },
      }],
    });
    expect(ruleOf(findings, 'list.pageName')).toBe(LIVENESS_DEAD_PROPERTY);
    for (const key of ['list.striped', 'list.bordered', 'list.virtualScroll']) {
      expect(ruleOf(findings, key), key).toBeUndefined();
    }
  });

  it('stays silent on a clean grid view', () => {
    const findings = lintLivenessProperties({
      views: [{ object: 'task', list: { type: 'grid', columns: ['title'] } }],
    });
    expect(findings).toEqual([]);
  });

  // ── webhook (#3461 bridge landed → #3490; #3494 prune; ADR-0131 D2) ─────
  // #3494 PRUNED the aspirational dead props from the schema and the #3489
  // materializer bridge made every remaining prop live. ADR-0131 D2 then
  // retired that bridge: a declared webhook is read from the registry and has
  // no Setup row. The two display-only props, `label` and `description`, stay
  // live all the same: the Studio metadata list and quick-find draw them off
  // `GET /api/v1/meta/webhook`, so the ledger grades them live and nothing
  // warns. Runs against the REAL webhook.json, so a ledger flip that is not
  // carried to authors fails here.

  it('stays silent on a declared webhook that authors every prop, label and description included', () => {
    const findings = lintLivenessProperties({
      webhooks: [{
        name: 'showcase_task_changed',
        label: 'Task Changed',
        object: 'showcase_task',
        triggers: ['create', 'update', 'delete'],
        url: 'https://hooks.example/showcase/task',
        method: 'POST',
        headers: { 'X-Team': 'crm' },
        secret: 'whsec_x',
        timeoutMs: 5000,
        isActive: true,
        description: 'Sends task lifecycle events to an external system.',
      }],
    });
    expect(findings).toEqual([]);
  });

  it('stays silent on a declared webhook that authors only what is delivered on', () => {
    const findings = lintLivenessProperties({
      webhooks: [{
        name: 'showcase_task_changed',
        object: 'showcase_task',
        triggers: ['create'],
        url: 'https://hooks.example/showcase/task',
        isActive: false,
      }],
    });
    expect(findings).toEqual([]);
  });

  // ── datasource (#4487 — the type was ungoverned until the ledger was seeded) ──
  // Runs against the REAL datasource.json. These pin the ledger→author loop for
  // the type that most needed it: 20 of its 43 props have no runtime consumer,
  // and until #4487 nothing told an author so.

  it('no longer warns on ANY datasource block — the whole dead surface is gone (#4583)', () => {
    // This assertion has now inverted twice, and the direction of travel is the
    // point. It began (#4487) asserting warnings on capabilities/healthCheck/
    // retryPolicy; batch A removed `capabilities`, so it narrowed to the other
    // two; batches B/C/D removed those as well. Every one of the twenty dead
    // datasource properties is now a hard parse rejection carrying its own
    // prescription — strictly stronger than an advisory lint warning, which is
    // why their ledger rows are deleted rather than flipped.
    //
    // Kept (rather than deleted) as a REGRESSION GUARD: it runs against the
    // real shipped ledger, so re-introducing a dead+authorWarn datasource
    // property fails here rather than shipping quietly.
    const findings = lintLivenessProperties({
      datasources: [{
        name: 'warehouse',
        label: 'Warehouse',
        driver: 'postgres',
        config: { host: 'db.internal', database: 'analytics' },
      }],
    });
    expect(findings).toEqual([]);
  });

  // The entry the whole audit was worth doing for. `capabilities.readOnly` read
  // as a safety switch and gated nothing — a datasource labelled a read replica
  // took writes like any other. #4583 REMOVED it rather than warn about it for
  // another release, so the check moved up a level: the lint no longer has an
  // opinion because the schema refuses the key outright. The prescription that
  // replaces the hint is asserted in `packages/spec` (datasource.test.ts), where
  // it can also assert the part a hint could not carry — that the enforced gate
  // does NOT cover managed datasources (#4584).
  it('no longer warns on capabilities.readOnly — the key is gone, not merely flagged (#4583)', () => {
    const findings = lintLivenessProperties({
      datasources: [{
        name: 'reporting',
        driver: 'postgres',
        config: { host: 'ro.internal', database: 'reporting' },
      }],
    });
    expect(findings.some((f) => f.message.includes('capabilities'))).toBe(false);
  });

  it('stays silent on a datasource that only sets live properties (#4487)', () => {
    const findings = lintLivenessProperties({
      datasources: [{
        name: 'warehouse',
        label: 'Warehouse',
        driver: 'postgres',
        config: { host: 'db.internal', database: 'analytics' },
        pool: { min: 1, max: 10 },
        ssl: { enabled: true, rejectUnauthorized: true },
        active: true,
        autoConnect: true,
        schemaMode: 'external',
        external: { allowWrites: false, allowedSchemas: ['public'] },
      }],
    });
    expect(findings).toEqual([]);
  });

  // ── #4488 — the nine remaining types, governed. Pins run against the REAL
  // ledgers, one per finding class the audit surfaced.

  // The app ledger's most important entries were the area-level gating keys
  // that FAILED OPEN — nothing evaluated them, so a "hidden"/"gated" area
  // showed for everyone, on the surface whose item-level siblings ARE enforced.
  // This test used to assert the WARNING. #4651 removed the keys (route B),
  // so the advisory lint must now say nothing about them: `NavigationAreaSchema`
  // is strict and rejects them at parse with the prescription, which reaches an
  // author harder and earlier than an advisory line, and warning about a key
  // that no longer parses is noise. Same disposition `homePageId` and
  // `areas.order` reached in #4667.
  //
  // Kept as a SILENCE pin rather than deleted: a half-reverted retirement
  // (ledger rows restored without the schema, or vice versa) shows up here.
  it('is silent on the fail-open area gates — retired in 17.0.0 (#4651)', () => {
    const findings = lintLivenessProperties({
      apps: [{
        name: 'crm',
        label: 'CRM',
        areas: [{
          id: 'area_sales',
          label: 'Sales',
          visible: "'sales' in current_user.positions",
          requiredPermissions: ['crm.access'],
          navigation: [],
        }],
      }],
    });
    const msgs = paths(findings);
    expect(msgs.some((m) => m.includes('areas.visible'))).toBe(false);
    expect(msgs.some((m) => m.includes('areas.requiredPermissions'))).toBe(false);
    expect(findings).toEqual([]);
  });

  // Anti-vacuity guard for the pin above. `lintLivenessProperties` resolves the
  // shipped ledgers off `@objectstack/spec/package.json` and returns [] when it
  // cannot find them — so "no findings" is also what a BROKEN lint returns, and
  // the silence pin alone would pass on a lint that had stopped reading ledgers
  // entirely. This asserts it still warns on a property that still warns
  // (`object.externalSharingModel`, a `dead` tombstone row since #23268 — a
  // `dead` verdict warns on an unparsed intake without an opt-in), in the
  // same call that authors the retired area gates: same process, same ledger
  // load, one warning and not three.
  it('the area-gate silence is a real verdict, not a lint that stopped loading ledgers', () => {
    const findings = lintLivenessProperties({
      objects: [{ name: 'widget', externalSharingModel: 'read' }],
      apps: [{
        name: 'crm',
        label: 'CRM',
        areas: [{
          id: 'area_sales',
          label: 'Sales',
          visible: "'sales' in current_user.positions",
          requiredPermissions: ['crm.access'],
          navigation: [],
        }],
      }],
    });
    expect(paths(findings).some((m) => m.includes('externalSharingModel'))).toBe(true);
    expect(paths(findings).some((m) => m.includes('areas.'))).toBe(false);
  });

  // email_template used to carry a per-artifact warn on `name`: the WHOLE
  // authoring surface was disconnected from sendTemplate (the webhook shape).
  // #4509 built the materializer bridge, so authoring stopped being a no-op and
  // a well-formed template warned about NOTHING. The type stayed in
  // TYPE_COLLECTIONS — a listed type with zero warns is the resolved state
  // (webhook sits there the same way) — so that a future regression that
  // re-deadens a prop starts warning again on its own.
  //
  // That happened once, by design: ADR-0131 D6/D10 retired the
  // `sys_email_template` row projection, the only reader of `category` and
  // `isSystem`, and the ledger graded both `dead`. Because `category` carried a
  // schema default, every PARSED template carried it, so the dead-property
  // advisory fired on every template and no author could clear it.
  //
  // #22876 retired both keys (ADR-0049 enforce-or-remove): `retiredKey()`
  // tombstones, so the parse refuses either with the prescription and a parsed
  // template carries neither. Their ledger rows stay `dead` (a tombstone keeps
  // the key in the walked shape), so this lint would still warn on a RAW body
  // that writes one — but the strict parse refuses that body first, which is
  // the channel that reaches the author. What this pins is the advisory leaving
  // the template a parse emits.
  it('is silent on a parsed email_template — the retired `category` / `isSystem` never reach it (#22876)', () => {
    const base = { name: 'crm.welcome', label: 'Welcome', subject: 'Hi {{user.name}}', bodyHtml: '<p>Welcome</p>' };

    expect(lintLivenessProperties({ emailTemplates: [base] })).toEqual([]);

    // The template a parse emits: every live default materialized, neither
    // retired key. Before the retirement this same object carried
    // `category: 'custom'` and drew the advisory.
    const parsed = EmailTemplateDefinitionSchema.parse(base) as Record<string, unknown>;
    expect(parsed).not.toHaveProperty('category');
    expect(parsed).not.toHaveProperty('isSystem');
    // CONTROL: the parse did materialize the live defaults, so the absence
    // above is the retirement and not a parse that emitted nothing.
    expect(parsed.locale).toBe('en-US');
    expect(parsed.active).toBe(true);
    expect(lintLivenessProperties({ emailTemplates: [parsed] })).toEqual([]);

    // The parse owns an authored value now: refused, with the prescription.
    for (const [key, value] of [['category', 'auth'], ['isSystem', true]] as const) {
      const refused = EmailTemplateDefinitionSchema.safeParse({ ...base, [key]: value });
      expect(refused.success, key).toBe(false);
      expect(refused.error?.issues[0]?.path, key).toEqual([key]);
      expect(refused.error?.issues[0]?.message, key).toMatch(
        new RegExp(`^\`email_template\\.${key}\` was removed in @objectstack/spec 18`),
      );
    }
  });

  // The advisory lint's job is the keys the PARSE still accepts. #4667 retired
  // the last batch it was warning about — book `translations` (both levels),
  // `job.id`, `translation.validationMessages`, `app.homePageId`,
  // `app.areas[].order` — so those warnings are gone by design: a strict
  // rejection or a `retiredKey` tombstone reaches the author harder and earlier
  // than an advisory line, and warning about a key that no longer parses would
  // be noise. `mapping.extractQuery` left the same way in #4509.
  //
  // This test pins that the lint has genuinely fallen silent on them, so a
  // half-reverted retirement (schema restored, ledger not, or vice versa) shows
  // up here rather than as a mysteriously chatty lint.
  it('is silent on the keys retired in #4509 / #4667 — the schema owns them now', () => {
    const findings = lintLivenessProperties({
      books: [{ name: 'crm_guide', label: 'CRM Guide', groups: [{ key: 'basics', label: 'Basics' }] }],
      jobs: [{
        name: 'nightly_sync',
        schedule: { type: 'cron', expression: '0 0 * * *' },
        handler: 'syncAll',
      }],
      // Bundle-shaped since #11288: `stack.translations` is locale-keyed, so the
      // item shape this fixture used to carry was never what the collection holds.
      translations: [{ 'zh-CN': { messages: { 'common.save': '保存' } } }],
      apps: [{ name: 'crm', label: 'CRM', navigation: [] }],
    });
    expect(findings).toEqual([]);
  });

  // The unwarnable-default rule, and what became of it.
  //
  // mapping `errorPolicy`/`batchSize` and selector `includeAll`/`placement`
  // were the four keys this lint structurally COULD NOT warn about: their
  // schema defaults materialize on every compiled artifact, so presence never
  // implied authorship, and their ledger entries carried `_authorWarnSkipped`
  // rather than `authorWarn`. That is precisely why they were REMOVED in 17.0.0
  // (#4509) instead of being warned about first — the strict schemas reject
  // them now, which is the only channel that ever reached those authors.
  //
  // The surviving assertion is the rule itself, not those four keys: a compiled
  // artifact carrying only materialized defaults must stay silent.
  it('stays silent on schema-default values and live-only artifacts (#4488)', () => {
    const findings = lintLivenessProperties({
      mappings: [{
        name: 'api_sync_orders',
        targetObject: 'order',
        fieldMapping: [{ source: 'Total', target: 'total' }],
        mode: 'upsert',
        upsertKey: ['external_ref'],
        // materialized default — must NOT warn:
        sourceFormat: 'csv',
      }],
      apps: [{
        name: 'sales',
        label: 'Sales',
        contextSelectors: [{
          id: 'active_region',
          label: 'Region',
          optionsSource: { endpoint: '/api/v1/regions', valueKey: 'id', labelKey: 'name' },
          // materialized defaults — must NOT warn:
          allValue: '',
          persist: 'query',
        }],
      }],
      seeds: [],
    });
    expect(findings).toEqual([]);
  });

  // ── #4956: the dashboard widget subtree ────────────────────────────────────
  //
  // These assertions are what make the drill worth doing on the AUTHOR side.
  // Until #4956 the ledger classified `dashboard.widgets` with one blanket
  // `live` and claimed in prose that the per-widget keys were classified in a
  // "DashboardWidgetSchema subtree" that never existed — so no widget key had a
  // verdict, and this lint (which is ledger-driven by design) had nothing to
  // say about any of them. Two things had to change together: the ledger gained
  // 22 child verdicts, and `dashboard` was registered in TYPE_COLLECTIONS.
  // Registering the type is the half that is easy to forget and impossible to
  // notice — the ledger would read correct and warn nobody.
  describe('dashboard widgets (#4956)', () => {
    const dash = (widget: Record<string, unknown>) => ({
      dashboards: [{
        name: 'sales_overview',
        label: 'Sales',
        widgets: [{ id: 'total_pipe', type: 'metric', dataset: 'orders', values: ['total'], ...widget }],
      }],
    });

    // ── #6774: `colorVariant` went LIVE, so this lint must go quiet on it ─────
    //
    // Until 2026-08-09 this block's first assertion was the opposite — that
    // authoring `colorVariant` produced a warning whose hint said "move it under
    // `options`". That advisory was correct on the premise it rested on: no
    // renderer read the top-level key. #5010 ruling B resolved the
    // enforce-or-remove the other way (keep the declaration, objectui
    // implements), and objectui#3359 / PR objectui#3799 landed the reader —
    // absorbed here by the `.objectui-sha` pin `09987b68`. The ledger row is
    // `live` now and carries no `authorWarn`, so the warning is gone and the
    // hint would have been telling authors to relocate a key that works.
    //
    // Kept as a SILENCE pin rather than deleted, the disposition #4651's area
    // gates reached above: a half-reverted flip (the ledger row restored to
    // `dead`, or the pin rolled back under it) shows up right here.
    it('no longer warns on `colorVariant` — the renderer reads it since objectui#3799 (#6774)', () => {
      const findings = lintLivenessProperties(dash({ colorVariant: 'teal' }));
      expect(findings.map((f) => f.message).some((m) => m.includes('widgets.colorVariant'))).toBe(false);
    });

    // ⚠️ What this flip COST, and where the debt was repaid. `widgets.colorVariant`
    // was the only warned entry in any ledger sitting under an array container,
    // so it was the only subject `getNested`'s array fan-out ever had; the
    // assertion that lived here — "fans out over EVERY widget, not just the
    // first" — could not be rewritten against a warn-map that is empty for
    // `dashboard`, and was filed as #7079 rather than downgraded into a silence
    // check that would pass on a lint which never walks past `widgets[0]`.
    //
    // #7079 was closed by re-subjecting: `app.props.navigation.children.runAction`
    // (#4848's spec half — `planned` + `authorWarn`) gave the fan-out a new
    // dotted subject under an array container, and the assertion was rewritten
    // against it in the `app navigation` block at the bottom of this file.
    // ⚠️ That subject is GONE TOO as of #10068, which flipped `runAction` live
    // once objectui shipped the consumer — and no dotted warned entry remains in
    // any ledger, so this time there is nothing to re-subject to. Re-filed as
    // **#10262**; see the `app navigation` block for the measurement and for why
    // it is a silence pin rather than a positive assertion on a fixture that
    // would pass on a broken walk.

    // ── #5010: four of these keys are RETIRED; their rows stay `dead` ────────
    //
    // When a key is retired the row keeps its `dead` verdict (the tombstone
    // keeps the key in the walked shape) and drops `authorWarn` and its old
    // "move the affordance" hint: the advisory was replaced by something
    // strictly louder — a `tsc` error and a parse error carrying the
    // prescription — and every door that parses stops there, before this rule.
    //
    // Until #16094 these pins asserted SILENCE, because a `dead` row warned only
    // when it opted in. Decision batch #60, option A, made the `dead` verdict
    // itself the warning, so the rule — handed an unparsed stack, as `os lint`
    // hands it — grades a retired key dead. The row warns only by its verdict,
    // so the hint is the `dead` default, never the row's note (the #16094
    // author-facing block at the bottom of this file). Pinned per key, so a row
    // that leaves the ledger or changes verdict shows up by name.
    //
    // #25767: the four #5010 keys were ≤16.x retirements, so their tombstones
    // aged out and their rows left the ledger — the rule grades nothing for
    // them now, and the strict widget parse refuses them as unknown keys. No
    // widget-level `dead` row remains one `children` level down (the depth the
    // ledger read walks; the `chartConfig.*` rows sit two down and were never
    // graded), so the per-key pin moves to the dashboard's own `refreshInterval`
    // row — a 17.x tombstone still `dead` in the ledger; the four are pinned
    // ABSENT below.
    it('grades the retired dashboard `refreshInterval` dead when handed an unparsed stack (#16094)', () => {
      const [dashboard] = dash({}).dashboards;
      const findings = lintLivenessProperties({ dashboards: [{ ...dashboard, refreshInterval: 60 }] });
      expect(ruleOf(findings, 'refreshInterval')).toBe(LIVENESS_DEAD_PROPERTY);
    });

    it.each(['actionUrl', 'actionType', 'actionIcon', 'aria'])(
      'no longer grades `%s` — a ≤16.x retirement whose row left with its tombstone (#25767)',
      (key) => {
        const value = key === 'aria' ? { ariaLabel: 'Total pipeline' } : 'x';
        const findings = lintLivenessProperties(dash({ [key]: value }));
        expect(ruleOf(findings, `widgets.${key}`)).toBeUndefined();
      },
    );

    // Anti-vacuity guard for every dashboard silence pin above — the shape
    // #4651's area gates use, and the reason those pins are worth keeping at
    // all. `lintLivenessProperties` returns [] when it cannot resolve the
    // shipped ledgers, so "no dashboard findings" is also what a lint that had
    // stopped reading ledgers returns; and since #6774 flipped `colorVariant`,
    // `dashboard` is a registered type with an EMPTY warn map, so nothing inside
    // the dashboard walk can tell a working walk from one that was dropped from
    // TYPE_COLLECTIONS. This authors all five once-warned widget keys and a
    // property that still warns (`object.externalSharingModel`, a `dead`
    // tombstone row since #23268) in the SAME call: same process, same ledger load, one
    // warning and not six.
    // Since #16094 the retired keys warn, so this one call also proves the
    // dashboard walk is registered and running: the `colorVariant` silence sits
    // beside the `refreshInterval` finding from the same walk, same dashboard,
    // same ledger load (#25767: the widget-level retired keys aged out).
    it('the dashboard silence is a real verdict, not a lint that stopped loading ledgers', () => {
      const [dashboard] = dash({
        chartConfig: { type: 'bar', xAxis: 'region', yAxis: 'total', series: ['total'] },
        colorVariant: 'teal',
      }).dashboards;
      const findings = lintLivenessProperties({
        objects: [{ name: 'widget', externalSharingModel: 'read' }],
        dashboards: [{ ...dashboard, refreshInterval: 60 }],
      });
      const messages = findings.map((f) => f.message);
      expect(messages.some((m) => m.includes('externalSharingModel'))).toBe(true);
      expect(ruleOf(findings, 'refreshInterval')).toBe(LIVENESS_DEAD_PROPERTY);
      expect(messages.some((m) => m.includes('widgets.colorVariant'))).toBe(false);
    });

    it('stays silent on a widget built entirely from live keys', () => {
      const findings = lintLivenessProperties(dash({
        title: 'Total Pipe',
        dimensions: ['region'],
        filter: { stage: 'closed_won' },
        layout: { x: 0, y: 0, w: 3, h: 2 },
        options: { limit: 10, sortBy: 'total' },
        requiresObject: 'order',
        requiresService: 'analytics',
        filterBindings: { dateRange: 'closed_at' },
        suppressWarnings: ['table-count-only'],
      }));
      expect(findings).toEqual([]);
    });
  });

  // ── #10068: `navigation.runAction` went LIVE, so this lint must go quiet ────
  //
  // Until 2026-08-20 this block held the POSITIVE fan-out assertions: `getNested`
  // resolves a dotted warn-map path by fanning it out over an ARRAY container
  // level, so `navigation.runAction` had to be found on EVERY navigation entry
  // and not just `navigation[0]`. Those assertions rested on the row carrying
  // `authorWarn` — #4848's spec half, `planned` because the declared deep-link
  // auto-run slot was validated at authoring while no shipped shell read it.
  //
  // #10068 flipped the row `live`: the objectui consumer landed (objectui#5216
  // via objectui PR #5354, absorbed by the `.objectui-sha` pin `9a3daf8`), so the
  // row drops `authorWarn` and this lint must say nothing about the key — an
  // advisory here would now tell authors the auto-run does not fire from a
  // declaration that does fire.
  //
  // ⚠️ THE FAN-OUT HAS LOST ITS SUBJECT FOR THE SECOND TIME, and it is now gone
  // for good rather than merely moved: `widgets.colorVariant` stopped being the
  // subject when #6774 flipped it live (filed as #7079), #7079 was closed by
  // re-subjecting to `navigation.runAction`, and that row has now flipped too.
  // Measured across all 30 shipped ledgers at this commit, EVERY remaining
  // warned entry is top-level (`agent.{lifecycle,memory,guardrails,
  // structuredOutput}`, `field.relatedListFilter`, `object.externalSharingModel` (`dead` since #23268),
  // `tool.outputSchema`, `translation.flows`) — and a top-level path never
  // reaches `getNested` at all, because `checkItem` takes the
  // `path.includes('.') ? getNested(…) : [item[path]]` branch. So there is no
  // dotted subject left anywhere to re-point at, and the fan-out is untested.
  // (That enumeration is dated to its own commit and has since lost a member:
  // `field.relatedListFilter` left the warned set in #19187 when objectui#4664
  // reached the pin. The claim it supports — every warned entry is TOP-LEVEL, so
  // no dotted subject is left — is unchanged by a top-level row leaving.
  // `translation.flows` has left it too, by the same route: it went `live` once
  // the runner reading the flow's own `label` reached the pin.)
  // Filed as **#10262**, which also carries the recommendation not to play this
  // round a third time (test the WALKER against a synthetic warn map, and leave
  // the ledger-driven coupling to the assertions that are genuinely about the
  // ledger). Deliberately NOT replaced with a bare positive assertion on some
  // single-entry fixture: that passes on a walk that stops at index 0, which is
  // the exact non-test #7079 was filed to avoid writing.
  //
  // What is kept is the disposition #6774 used for `colorVariant`: a SILENCE pin
  // (so a half-reverted flip — the ledger row restored to `planned`, or the
  // objectui pin rolled back under it — shows up right here) plus the
  // anti-vacuity guard below, because `lintLivenessProperties` returns [] both
  // when the walk is broken and when it cannot resolve the ledgers at all.
  describe('app navigation (#10068 — the deep-link slot is live now)', () => {
    const navApp = (navigation: Record<string, unknown>[]) => ({
      apps: [{ name: 'crm_app', label: 'CRM', navigation }],
    });

    const navItem = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      type: 'object',
      objectName: 'crm_lead',
      label: 'Leads',
      ...extra,
    });

    // The silence pin. Authored on `navigation[1]` and nowhere on
    // `navigation[0]` — the shape the old positive assertion used — so this
    // keeps saying something specific about the entry the walk would have had
    // to reach, rather than only about the first one.
    it('no longer warns on `navigation.runAction` — the shell consumes it since objectui#5216 (#10068)', () => {
      const findings = lintLivenessProperties(navApp([
        navItem('nav_accounts', { objectName: 'crm_account', label: 'Accounts' }),
        navItem('nav_leads', { runAction: 'create_lead' }),
      ]));
      expect(paths(findings).some((m) => m.includes('navigation.runAction'))).toBe(false);
    });

    // Same pin with the key on index 0 and on several entries at once: a
    // half-reverted flip is caught wherever the author happened to put it.
    it('stays quiet however many navigation entries author the slot', () => {
      const findings = lintLivenessProperties(navApp([
        navItem('nav_accounts', { objectName: 'crm_account', runAction: 'create_account' }),
        navItem('nav_leads', { runAction: 'create_lead' }),
        navItem('nav_contacts', { objectName: 'crm_contact', runAction: 'create_contact' }),
      ]));
      expect(paths(findings).some((m) => m.includes('navigation.runAction'))).toBe(false);
    });

    // Anti-vacuity guard for both silence pins above — the shape the dashboard
    // block uses, and the reason those pins are worth keeping at all.
    // `lintLivenessProperties` returns [] when it cannot resolve the shipped
    // ledgers, so "no navigation findings" is also what a lint that had stopped
    // reading ledgers returns; and with `runAction` live, `app` has no warned
    // nav key left, so nothing inside the app walk can tell a working walk from
    // one that was dropped from TYPE_COLLECTIONS. This authors the flipped key
    // and a property that still warns (`object.externalSharingModel`, a `dead`
    // tombstone row since #23268) in the SAME call: same process, same ledger load,
    // one warning and not two.
    it('the navigation silence is a real verdict, not a lint that stopped loading ledgers', () => {
      const findings = lintLivenessProperties({
        objects: [{ name: 'widget', externalSharingModel: 'read' }],
        ...navApp([navItem('nav_leads', { runAction: 'create_lead' })]),
      });
      const messages = findings.map((f) => f.message);
      expect(messages.some((m) => m.includes('externalSharingModel'))).toBe(true);
      expect(messages.some((m) => m.includes('navigation.runAction'))).toBe(false);
    });

    it('stays silent on navigation entries that author no warned key', () => {
      const findings = lintLivenessProperties(navApp([
        navItem('nav_accounts', { objectName: 'crm_account', label: 'Accounts' }),
        navItem('nav_leads', { viewName: 'hot_leads' }),
      ]));
      expect(findings).toEqual([]);
    });
  });

  // ── #19187: the related-list filter is applied by the derived list now ─────
  //
  // `field.relatedListFilter` was seeded `planned` + `authorWarn` by #8704, the
  // contract-first spec half of objectui#4664, and its ledger note wrote its own
  // flip condition: flip to `live` and drop `authorWarn` when that consumer
  // lands. It landed — objectui d796c8dde (objectui PR #6946), an ancestor of
  // this repo's `.objectui-sha` pin `53ded82bf7` (`git merge-base
  // --is-ancestor` exit 0) — so `deriveRelatedLists` puts the authored value on
  // the derived descriptor and `RecordDetailView` writes it onto the synthesized
  // `record:related_list` node, which ANDs it with the parent-relationship
  // condition and composes the same pair for the tab badge.
  //
  // Until the row was flipped, this lint repeated the row's `authorHint` — "the
  // auto-derived related list does not apply this filter yet" — at every
  // compile, about a key the PINNED console applies. That is the same defect
  // shape as `dashboard.widgets.colorVariant` (#6774) and
  // `app.…navigation.runAction` (#10068): an advisory that survives its own
  // premise stops being stale bookkeeping and becomes a false sentence steering
  // authors off a working key.
  //
  // What is kept here is the disposition those two flips used: a SILENCE pin (so
  // a half-reverted flip — the ledger row restored to `planned`, or the objectui
  // pin rolled back under it — shows up right here) plus the anti-vacuity guard
  // below, because `lintLivenessProperties` returns [] both when the walk is
  // broken and when it cannot resolve the ledgers at all.
  //
  // ⚠️ `field.json` now carries NO warned row at any depth, so `loadWarnMap(dir,
  // 'field')` is empty and `lintLivenessProperties` skips the field walk
  // entirely on the `if (fieldWarn.size > 0)` guard. Every assertion below is
  // therefore about silence, and the guard is what makes the silence readable.
  describe('field related-list filter (#19187 — the derived list applies it now)', () => {
    const accountWith = (...fields: Record<string, unknown>[]) => ({
      objects: [{ name: 'account', label: 'Account', fields }],
    });
    const filtered = (name: string) => ({
      name,
      type: 'master_detail',
      reference: 'crm_order',
      relatedListFilter: { status: { $ne: 'deleted' } },
    });

    // The silence pin. Authored on `fields[1]` and nowhere on `fields[0]` — the
    // shape the old positive assertion used — so this keeps saying something
    // specific about the field the walk would have had to reach.
    it('no longer warns on `relatedListFilter` — the derived list applies it since objectui#4664 (#19187)', () => {
      const findings = lintLivenessProperties(accountWith(
        { name: 'owner', type: 'lookup', reference: 'sys_user' },
        filtered('related_orders'),
      ));
      expect(paths(findings).some((m) => m.includes('relatedListFilter'))).toBe(false);
    });

    // Same pin with the key on index 0 and on several fields at once: a
    // half-reverted flip is caught wherever the author happened to put it.
    it('stays quiet however many fields author the filter', () => {
      const findings = lintLivenessProperties(accountWith(
        filtered('related_orders'),
        filtered('related_invoices'),
        filtered('related_cases'),
      ));
      expect(paths(findings).some((m) => m.includes('relatedListFilter'))).toBe(false);
    });

    // Anti-vacuity guard for both silence pins above — the shape the dashboard
    // and navigation blocks use, and the reason those pins are worth keeping at
    // all. It answers ONE question, and the test name is narrowed to exactly
    // that question: could this file's silence be coming from a lint that never
    // resolved the ledger DIRECTORY? `lintLivenessProperties` returns [] outright
    // when `resolveLivenessDir()` finds nothing, so "no field findings" is also
    // what a lint holding no ledgers at all returns; and with `relatedListFilter`
    // live the FIELD ledger has no warned row left, so nothing inside the field
    // walk can tell those two apart on its own. This authors the flipped key and
    // a property that still warns — `object.externalSharingModel` (`dead`, #23268), on
    // the very object carrying the fields — in the SAME call: one warning and
    // not two, out of a directory that demonstrably resolved.
    //
    // ⚠️ What it does NOT cover, measured rather than assumed: a missing or
    // unparseable `field.json` ALONE. `loadWarnMap` returns an empty map
    // SILENTLY for both — `lint-liveness-properties.ts:77` for the absent file,
    // `:81-83` for the parse failure — and `object` and `field` are two separate
    // loads (`:485-486`), so the second warning below still arrives from
    // `object.json` and this test stays green. With the row live, a lost
    // `field.json` is observationally identical to the flip from inside
    // `lintLivenessProperties`. That blind spot belongs to `loadWarnMap`'s silent
    // returns, is shared by the #6774 and #10068 blocks this one is modelled on,
    // and is left to its own card rather than patched in behind a test name.
    it('the related-list silence is a real verdict, not a lint that never resolved the ledger directory', () => {
      const findings = lintLivenessProperties({
        objects: [{
          name: 'account',
          externalSharingModel: 'read',
          fields: [filtered('related_orders')],
        }],
      });
      const messages = findings.map((f) => f.message);
      expect(messages.some((m) => m.includes('externalSharingModel'))).toBe(true);
      expect(messages.some((m) => m.includes('relatedListFilter'))).toBe(false);
    });

    it('stays silent on fields that author no warned key', () => {
      const findings = lintLivenessProperties(accountWith(
        { name: 'owner', type: 'lookup', reference: 'sys_user' },
        { name: 'amount', type: 'currency', precision: 2 },
      ));
      expect(findings).toEqual([]);
    });
  });

  // ── #22611 → #22639: a list view's and a dashboard's audience gate shipped
  // spec-first, `planned` + `authorWarn`, and the `/meta` read gate now applies
  // it (#22639), so both rows are `live`, citing the gate, with `authorWarn`
  // and `authorHint` dropped. REAL LEDGER: contract tests on the two shipped
  // rows. The two warn pins below turned red at that flip ON PURPOSE and are
  // re-subjected to the silence — a `live` row never warns. Each authors the
  // flipped key beside a property that still warns
  // (`object.externalSharingModel`, `dead` since #23268) in the SAME call: one ledger load, one
  // warning, so the silence is a reading and not a lint that stopped loading
  // ledgers (which also answers []).
  describe('list-view and dashboard audience gate (#22611 → #22639 — live, enforced by the /meta read gate)', () => {
    const GATE = ['clm_legal_workbench.view'];
    const LIT = { objects: [{ name: 'widget', externalSharingModel: 'read' }] };
    const viewWith = (list: Record<string, unknown>) =>
      ({ object: 'clm_contract', list: { type: 'grid', columns: ['name'], ...list } });
    const boardWith = (extra: Record<string, unknown>) =>
      ({ name: 'legal_workbench', label: 'Legal Workbench', widgets: [], ...extra });
    const shippedRow = (type: 'view' | 'dashboard') => {
      const ledger = JSON.parse(readFileSync(join(shippedLedgerDir(), `${type}.json`), 'utf8'));
      return type === 'view' ? ledger.props.list.children.requiredPermissions : ledger.props.requiredPermissions;
    };
    const lit = (findings: { message: string; rule: string }[]) =>
      expect(ruleOf(findings, 'externalSharingModel')).toBe(LIVENESS_DEAD_PROPERTY);

    for (const [type, path, stack] of [
      ['view', 'list.requiredPermissions', { views: [viewWith({ requiredPermissions: GATE })] }],
      ['dashboard', 'requiredPermissions', { dashboards: [boardWith({ requiredPermissions: GATE })] }],
    ] as const) {
      it(`is silent on an authored \`${path}\` (${type}) — the row is \`live\`, cites the gate, and carries no author warning`, () => {
        const findings = lintLivenessProperties({ ...LIT, ...stack });
        lit(findings);
        expect(ruleOf(findings, path)).toBeUndefined();
        const row = shippedRow(type);
        // Anti-vacuity: the row is the shape this pin now exists for.
        expect(row.status).toBe('live');
        expect(row).not.toHaveProperty('authorWarn');
        expect(row).not.toHaveProperty('authorHint');
        expect(row.evidence).toContain('packages/rest/src/meta-item-read-gate.ts#holdsRequiredPermissions');
      });
    }

    it('stays silent on a view and a dashboard that author no gate — in a call that still warns', () => {
      // Authored or not, the key warns nobody now; the lit control is what
      // makes each silence a reading.
      const viewQuiet = lintLivenessProperties({ ...LIT, views: [viewWith({})], dashboards: [boardWith({ requiredPermissions: GATE })] });
      lit(viewQuiet);
      expect(ruleOf(viewQuiet, 'list.requiredPermissions')).toBeUndefined();
      expect(ruleOf(viewQuiet, 'requiredPermissions')).toBeUndefined();

      const boardQuiet = lintLivenessProperties({ ...LIT, views: [viewWith({ requiredPermissions: GATE })], dashboards: [boardWith({})] });
      lit(boardQuiet);
      expect(ruleOf(boardQuiet, 'list.requiredPermissions')).toBeUndefined();
      expect(ruleOf(boardQuiet, 'requiredPermissions')).toBeUndefined();
    });
  });

  // ── #11288: `stack.translations` is a locale-keyed BUNDLE, not an item ──────
  //
  // Every other collection in `TYPE_COLLECTIONS` is a flat array of items whose
  // TOP-LEVEL keys are the ledger's props. `translations` is not: an item of
  // `stack.translations` is a `TranslationBundle` — `z.record(LocaleSchema,
  // TranslationDataSchema)` (`packages/spec/src/stack.zod.ts:275`) — so every
  // warned group sits one level down, under a locale code. Walked flat, the
  // lookup read `bundle['flows']`, which a bundle has at no depth reachable
  // that way, and the ENTIRE translation ledger warned nobody for file-authored
  // bundles — the only way apps author translations today. Measured on a real
  // app as a zero-delta ablation: an injected `flows:` section produced 0 new
  // findings (91 issues before and after).
  //
  // ⚠️ These fixtures are locale-keyed ON PURPOSE, and the anti-fixture at the
  // bottom of the block is why. A `TranslationItem`-shaped fixture warns on the
  // BROKEN walk, so it would have been green from the day the bug shipped and
  // pinned nothing.
  describe('translation bundles are locale-keyed (#11288)', () => {
    /**
     * A `flows` group as an author writes it. `flows` is `live` on the shipped
     * ledger, so it is authored below only where the pin is SILENCE; the walk
     * pins author the planted {@link SYNTH_WARNED_GROUP} instead.
     */
    const flowsGroup = { lead_conversion: { label: '线索转化', screens: { screen_1: { title: '转化详情' } } } };

    it('warns on a warned group authored under a locale entry', () => {
      const findings = lintWithPlantedGroup({
        translations: [{ 'zh-CN': { [SYNTH_WARNED_GROUP]: synthWarnedGroup } }],
      });
      expect(paths(findings).some((m) => m.includes(`\`${SYNTH_WARNED_GROUP}\``))).toBe(true);
      expect(findings.map((f) => f.where)).toEqual(["translation bundle #0 · locale 'zh-CN'"]);
      expect(findings[0]?.hint).toBe(SYNTH_WARNED_GROUP_HINT);
    });

    // The walk has two levels and both can stop early. Authored on the SECOND
    // locale of the SECOND bundle, so neither an outer nor an inner walk that
    // visits only index 0 can pass this.
    it('reaches every locale of every bundle, not just the first of each', () => {
      const findings = lintWithPlantedGroup({
        translations: [
          { en: { messages: { 'common.save': 'Save' } } },
          {
            ja: { messages: { 'common.save': '保存' } },
            'zh-CN': { [SYNTH_WARNED_GROUP]: synthWarnedGroup },
          },
        ],
      });
      expect(findings.map((f) => f.where)).toEqual(["translation bundle #1 · locale 'zh-CN'"]);
    });

    // `flows` is among the live groups authored here: the shipped row went
    // `live` once the runner read the flow's own `label` as well as `screens`,
    // so a half-reverted flip (the row `live` again but still opted in to a
    // warning, or `planned` again) surfaces as a finding on this bundle.
    it('stays silent on a bundle that authors only live groups', () => {
      const findings = lintLivenessProperties({
        translations: [{
          'zh-CN': {
            objects: { crm_lead: { label: '线索' } },
            messages: { 'common.save': '保存' },
            flows: flowsGroup,
          },
        }],
      });
      expect(findings).toEqual([]);
    });

    // Anti-vacuity guard for the silence pin above — the shape the dashboard and
    // navigation blocks use. `lintLivenessProperties` returns [] both when a walk
    // is broken and when it cannot resolve the shipped ledgers at all, so the
    // silence needs a witness that the ledgers ARE loaded in the same call. Pairs
    // the clean bundle with `object.externalSharingModel`, which still warns (a
    // `dead` tombstone row since #23268): same process, same ledger load, one warning and not two.
    it('the translation silence is a real verdict, not a lint that stopped loading ledgers', () => {
      const findings = lintLivenessProperties({
        objects: [{ name: 'widget', externalSharingModel: 'read' }],
        translations: [{ 'zh-CN': { objects: { crm_lead: { label: '线索' } }, flows: flowsGroup } }],
      });
      const messages = findings.map((f) => f.message);
      expect(messages.some((m) => m.includes('externalSharingModel'))).toBe(true);
      expect(messages.some((m) => m.includes('flows'))).toBe(false);
    });

    // THE ANTI-FIXTURE, and the reason every pin above is bundle-shaped. This is
    // the shape the broken walk assumed: a `TranslationItem` — `locale` plus the
    // same groups at the TOP level — which is the RUNTIME metadata door
    // (`packages/spec/src/kernel/metadata-type-schemas.ts:158`), not this
    // collection. It warns on the broken walk and must not here:
    // `stack.translations` is `z.record(LocaleSchema, TranslationDataSchema)`, so
    // this object would have to mean a locale named after the group, whose value
    // is `TranslationData` — a parse error two tiers before this advisory runs.
    // Runtime-authored items reach this lint through no door at all: no stack
    // collection carries them, and the rule is `surfaces: CLI_ONLY`, so it does
    // not run at the runtime publish gate either.
    // Driven against the planted ledger, where the same group authored under a
    // locale DOES warn (the first pin of this block): on the shipped ledger no
    // translation group warns, so a silence there would pin nothing.
    it('does not treat a runtime `TranslationItem` shape as a bundle', () => {
      const findings = lintWithPlantedGroup({
        translations: [{ name: 'zh_cn', locale: 'zh-CN', [SYNTH_WARNED_GROUP]: synthWarnedGroup }],
      });
      expect(findings).toEqual([]);
    });

    // "Advisory only — returns findings, never throws" is the function's own
    // contract, and a bundle walk adds two levels that can be malformed.
    it('never throws on a malformed bundle, and keeps walking past it', () => {
      const findings = lintWithPlantedGroup({
        translations: [null, { 'zh-CN': null }, { en: { [SYNTH_WARNED_GROUP]: synthWarnedGroup } }],
      });
      // The bundle is the third list item the author wrote and is reported as
      // `#1`: since #15636 this walk reads through `recordsOf`, which drops the
      // two unreadable members before numbering. #15552 settled that trade —
      // the positional index counts the entries a rule can READ, and what the
      // contract pins is that the readable bundle is still judged, not where it
      // sits. (Where a suite pins the author-file position instead, it keeps
      // its raw walk: see `reference-integrity-suite.test.ts`.)
      expect(findings.map((f) => f.where)).toEqual(["translation bundle #1 · locale 'en'"]);
    });
  });

  // ── #11385: the "never throws" contract also covers object/field items and
  // every flat TYPE_COLLECTIONS entry ─────────────────────────────────────────
  //
  // The translation bundle walk above guards its two levels (#11383,
  // `isRecord(bundle)` / `isRecord(data)`). Three other walks read
  // `item.name` (or `item.object`) straight off every collection element with
  // no such guard: the object walk, the field walk nested under it, and the
  // flat loop that covers every OTHER governed type in TYPE_COLLECTIONS
  // (flow/action/agent/tool/…). A `null` element — a malformed hand-built or
  // unparsed stack, which the exported `stack: AnyRec` signature permits —
  // threw `TypeError: Cannot read properties of null (reading 'name')`
  // instead of being skipped, breaking the docblock's own "Advisory only —
  // returns findings, never throws" promise. Each case below pairs the
  // malformed element with a well-formed one carrying a REAL still-`authorWarn`
  // ledger row, so the assertion proves two things at once: no throw, and the
  // walk kept going past the bad element instead of aborting silently.
  describe('never throws on a malformed collection item (#11385)', () => {
    it('flat TYPE_COLLECTIONS loop: skips a null item and keeps walking past it', () => {
      const findings = lintLivenessProperties({
        // tool.outputSchema is a real, currently-`experimental` ledger row (see
        // "warns on an experimental prop" above) — a real ledger witness,
        // not a synthetic one.
        tools: [null, { name: 't1', outputSchema: { type: 'object' } }],
      });
      expect(paths(findings).some((m) => m.includes('`outputSchema`'))).toBe(true);
    });

    it('object walk: skips a null item and keeps walking past it', () => {
      const findings = lintLivenessProperties({
        objects: [null, { name: 'widget', externalSharingModel: 'read' }],
      });
      expect(paths(findings).some((m) => m.includes('externalSharingModel'))).toBe(true);
    });

    // ⚠️ THE FIELD CASE LOST ITS SUBJECT (#19187), and unlike the fan-out
    // block at the bottom of this file the code path went with it (that block's
    // own `#10262` citation is left as found; the number resolves in NEITHER
    // objectstack nor objectui — measured, with `#7079` answering 200 on the
    // same instrument — so this comment names the block rather than re-citing
    // it): `field.relatedListFilter` was the
    // ONE `authorWarn` row on `field.json` at any depth, so flipping it `live`
    // empties `loadWarnMap(dir, 'field')` and `lintLivenessProperties` skips the
    // whole field loop on `if (fieldWarn.size > 0)` — the `if (!isRecord(field))
    // continue` guard this case was written for is not reached at all today.
    // There is no other warned field row to re-subject to: the field walk reads
    // `field.json` and nothing else.
    //
    // So the fixture is kept and the CLAIM is narrowed to the half that is still
    // real — a malformed `fields` array hanging off a well-formed object does
    // not throw, and the object walk still reaches its own finding past it. The
    // "kept walking past the null FIELD" half is NOT asserted, because with the
    // loop gated off it would pass over a walk that never ran: the vacuous shape
    // #7079 was filed to avoid writing. Re-point this at a real field row the
    // day `field.json` warns again; the gap is reported rather than papered over.
    it('field walk: a malformed `fields` array under a well-formed object neither throws nor stops the object walk', () => {
      const findings = lintLivenessProperties({
        objects: [{
          name: 'widget',
          externalSharingModel: 'read',
          fields: [null, { name: 'related_orders', type: 'text', relatedListFilter: { field: 'account_id' } }],
        }],
      });
      expect(paths(findings).some((m) => m.includes('externalSharingModel'))).toBe(true);
      expect(paths(findings).some((m) => m.includes('relatedListFilter'))).toBe(false);
    });
  });
});

// ── #10262: the array fan-out, tested at the WALKER's own level ──────────────
//
// Everything above this line is deliberately ledger-driven: it asserts against
// the REAL ledgers shipped by `@objectstack/spec`, which is what makes those
// assertions contract tests. This block is the one exception, and the reason is
// recorded twice over in the comments above.
//
// `getNested`'s array fan-out — a dotted warn-map path resolved over an ARRAY
// container level must visit EVERY element, not just index 0 — is reachable
// only from a DOTTED warned entry, because `checkItem` takes the
// `path.includes('.') ? getNested(item, path) : [item[path]]` branch. Its
// subject was therefore always "whichever row happens to carry `authorWarn`
// under an array container today", and that is a ledger verdict: verdicts move.
// Twice a row correctly flipping to `live` deleted this coverage —
// `dashboard.widgets.colorVariant` (#6774, filed as #7079) and then
// `app.…navigation.children.runAction` (#10068, filed as #10262) — and as of
// #10262 every warned entry in all 30 shipped ledgers is top-level, so there is
// nothing left to re-subject to and no reason to expect a third subject to last.
//
// So this block drives the walker with a SYNTHETIC warn map through the
// package-internal seam (`checkItemAgainstWarnMap`, `getNested` — module
// exports, not re-exported by `src/index.ts`, not in the package's `exports`
// map). No ledger flip can empty it. The cost is honest and bounded: these
// assertions say nothing about which properties the ledger warns on — that
// stays the job of every other block in this file.
describe('the array fan-out, against a synthetic warn map (#10262)', () => {
  // #11384: `status: 'dead'` is explicit on purpose. Before that fix, `describe()`
  // graded any non-`experimental` entry `dead` by fallthrough, so a synthetic
  // entry with no `status` at all worked here by accident; now an entry that
  // does not name a recognised status throws (the loud boundary the card asked
  // for), so this walker-only fixture must declare one — `dead` is arbitrary,
  // this block asserts nothing about verdicts, only about the fan-out.
  const warnOn = (...paths: string[]) =>
    new Map(paths.map((p) => [p, { status: 'dead', authorWarn: true, authorHint: 'synthetic (#10262)' }] as const));

  /** `n` navigation entries; those at `authored` set the warned key. */
  const navItems = (n: number, authored: number[]) =>
    Array.from({ length: n }, (_, i) => ({
      id: `nav_${i}`,
      type: 'object',
      objectName: 'crm_lead',
      ...(authored.includes(i) ? { runAction: `create_${i}` } : {}),
    }));

  describe('getNested', () => {
    it('resolves one value per element of an array container, in order', () => {
      expect(getNested({ navigation: navItems(3, [0, 1, 2]) }, 'navigation.runAction'))
        .toEqual(['create_0', 'create_1', 'create_2']);
    });

    // The load-bearing shape: a walk that stopped at index 0 returns
    // `[undefined]` here — one entry, not three — while every fixture that
    // authors the key on the FIRST element keeps passing. That asymmetry is
    // exactly why a positive assertion on a single-entry fixture is not a test
    // of the fan-out (#7079's original reasoning).
    it('visits elements that do NOT set the key rather than filtering them out', () => {
      expect(getNested({ navigation: navItems(3, [2]) }, 'navigation.runAction'))
        .toEqual([undefined, undefined, 'create_2']);
    });

    it('flattens a trailing array container one step (`nodes.tags` → every tag)', () => {
      expect(getNested({ nodes: [{ tags: ['a', 'b'] }, { tags: ['c'] }] }, 'nodes.tags'))
        .toEqual(['a', 'b', 'c']);
    });

    it('treats a missing parent level as absent instead of throwing', () => {
      expect(getNested({}, 'navigation.runAction')).toEqual([]);
      expect(getNested({ navigation: null }, 'navigation.runAction')).toEqual([]);
    });
  });

  describe('checkItem via the dotted branch', () => {
    // The anti-index-0 assertion, restored as a property of the walker: the
    // warned key is authored on exactly ONE entry of a four-entry container,
    // and the walk must find it wherever that entry sits. A `getNested` that
    // stopped at index 0 passes case 0 and fails 1, 2 and 3.
    it.each([0, 1, 2, 3])('finds a warned key authored on navigation[%i] alone', (index) => {
      const findings = checkItemAgainstWarnMap(
        'app',
        { name: 'crm_app', navigation: navItems(4, [index]) },
        "app 'crm_app'",
        warnOn('navigation.runAction'),
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('navigation.runAction');
      expect(findings[0].where).toBe("app 'crm_app'");
    });

    it('reports once per (item, path) however many entries author the key', () => {
      const findings = checkItemAgainstWarnMap(
        'app',
        { name: 'crm_app', navigation: navItems(4, [0, 1, 2, 3]) },
        "app 'crm_app'",
        warnOn('navigation.runAction'),
      );
      expect(findings).toHaveLength(1);
    });

    it('stays silent when no entry authors the warned key', () => {
      const findings = checkItemAgainstWarnMap(
        'app',
        { name: 'crm_app', navigation: navItems(4, []) },
        "app 'crm_app'",
        warnOn('navigation.runAction'),
      );
      expect(findings).toEqual([]);
    });
  });
});

// ── #11384: `describe()` gives `dead` / `experimental` / `planned` DISTINCT
// verdicts — own rule id, own message, own default hint — and refuses to guess
// on a status it does not recognise instead of silently grading it `dead`.
//
// The bug: a `planned` row (declared, and a consumer is being built against it
// — the OPPOSITE of `dead`) fell through the old two-branch `describe()` into
// the `dead` branch, so the finding's MESSAGE told the author to remove
// something the ledger's own `authorHint`/`note` on the SAME finding said to
// keep. `field.relatedListFilter`, `object.externalSharingModel` and
// `translation.flows` are the three shipped rows this hit. None still does:
// `field.relatedListFilter` and `translation.flows` have both gone `live`, each
// once its reader reached the `.objectui-sha` pin, and
// `object.externalSharingModel` was retired (#23268) — its row is now a `dead`
// tombstone, so it pins the `dead` branch against the real ledger below.
//
// The real ledgers currently have PLANNED rows and EXPERIMENTAL rows, but — as
// this file's other comments document at length (#2377, #3896, #4509) — no
// `dead`+`authorWarn` row survives in tree; every one that existed was retired
// via enforce-or-remove rather than kept around to warn about. So the `dead`
// branch, the `live`-mistakenly-warned case, and the unrecognised-status throw
// are pinned here against SYNTHETIC entries through the `checkItemAgainstWarnMap`
// seam (#10262) — exactly the kind of verdict-level testing that seam exists
// for; the PLANNED branch is pinned against BOTH the real ledgers (so it stays
// a contract test) and a synthetic no-hint entry (to pin the DEFAULT wording).
describe('dead / experimental / planned / live-elsewhere verdicts are distinct, and unknown statuses fail loud (#11384, #14057)', () => {
  const oneEntry = (entry: Record<string, unknown>) => new Map([['gizmo', entry]]);

  // ── REAL LEDGER: the three rows the card captured ──────────────────────
  //
  // `translation.flows` no longer has a planned REAL LEDGER case: it went
  // `live` once the console's screen-flow runner read the flow's own `label`
  // as well as `screens`, so it warns about nothing and can pin no verdict.
  // What its case held is split in two below and nothing is dropped: the
  // shipped row's SILENCE on the real ledger, and the planned verdict's wording
  // WITH an authorHint (rule id, non-contradictory message, hint shown) on a
  // planted translation group, the one shape no shipped row carries any more.
  it('REAL LEDGER: translation.flows is `live` — authoring it warns nothing, in a call that still warns', () => {
    const findings = lintLivenessProperties({
      objects: [{ name: 'widget', externalSharingModel: 'read' }],
      translations: [{
        'zh-CN': { flows: { lead_conversion: { label: '线索转化', screens: { screen_1: { title: '转化详情' } } } } },
      }],
    });
    // Anti-vacuity: the same call, the same ledger load, still raises the
    // object's `dead` tombstone row, so the silence is a reading and not an unloaded lint.
    expect(findings.map((f) => f.message).filter((m) => m.includes('externalSharingModel'))).toHaveLength(1);
    expect(findings.filter((f) => f.where.startsWith('translation bundle'))).toEqual([]);
  });

  it('PLANTED: a planned + authorWarn translation group with an authorHint — planned rule id, non-contradictory message, hint preserved', () => {
    const findings = lintWithPlantedGroup({
      translations: [{ 'zh-CN': { [SYNTH_WARNED_GROUP]: synthWarnedGroup } }],
    });
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.rule).toBe('liveness-planned-property');
    expect(f.message).not.toContain('dead');
    expect(f.message).toContain('is planned');
    // The row's own authorHint, shown as written and not contradicted by the
    // message sitting next to it.
    expect(f.hint).toBe(SYNTH_WARNED_GROUP_HINT);
  });

  // ⚠️ The third of the card's rows, `field.relatedListFilter`, no longer has a
  // REAL LEDGER case here: #19187 flipped it `live` once objectui#4664 reached
  // the `.objectui-sha` pin, so it warns about nothing and can pin no verdict.
  // Its silence is pinned in the `field related-list filter (#19187)` block
  // above, where a half-reverted flip surfaces. The PLANNED branch's default
  // wording is pinned on the synthetic no-hint entry below; the real-ledger
  // case below now pins the DEAD branch on `object.externalSharingModel`, the
  // row #23268 retired.

  it('REAL LEDGER: object.externalSharingModel (dead tombstone, no authorHint) — dead rule id, the dead DEFAULT hint, never its ledger note', () => {
    const findings = lintLivenessProperties({ objects: [{ name: 'widget', externalSharingModel: 'read' }] });
    const f = findings.find((x) => x.message.includes('externalSharingModel'));
    expect(f).toBeDefined();
    expect(f!.rule).toBe(LIVENESS_DEAD_PROPERTY);
    expect(f!.message).toContain('has no runtime effect (liveness: dead)');
    const ledger = JSON.parse(readFileSync(join(shippedLedgerDir(), 'object.json'), 'utf8'));
    const row = ledger.props.externalSharingModel;
    // Anti-vacuity: the row is the retired shape this pin reads — `dead`, no
    // opt-in needed, no authorHint, maintainer prose in its note.
    expect(row.status).toBe('dead');
    expect(row.authorWarn).toBeUndefined();
    expect(row.authorHint).toBeUndefined();
    expect(row.note).toMatch(/#\d+/);
    expect(f!.hint).toBe(
      checkItemAgainstWarnMap('gadget', { name: 'g1', gizmo: 'x' }, "gadget 'g1'", oneEntry({ status: 'dead' }))[0].hint,
    );
    expect(f!.hint).toContain('Remove it');
    expect(f!.hint).not.toMatch(/#\d+/);
    expect(f!.hint).not.toContain(row.note);
  });

  // ── SYNTHETIC: the default hint per verdict, when neither authorHint nor
  // note is present — the shape #11384 explicitly called out ("the default
  // hint for a planned row without an authorHint must NOT say 'Remove it'") ──
  it('SYNTHETIC: a planned entry with no authorHint/note gets the planned DEFAULT hint, never "Remove it"', () => {
    const findings = checkItemAgainstWarnMap(
      'gadget',
      { name: 'g1', gizmo: 'x' },
      "gadget 'g1'",
      oneEntry({ status: 'planned', authorWarn: true }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe('liveness-planned-property');
    expect(findings[0].message).not.toContain('dead');
    expect(findings[0].hint).not.toContain('Remove it');
    expect(findings[0].hint.toLowerCase()).toContain('keep it');
  });

  it('SYNTHETIC: a dead entry with no authorHint/note keeps the dead rule id, "liveness: dead" message and the "Remove it" default hint', () => {
    const findings = checkItemAgainstWarnMap(
      'gadget',
      { name: 'g1', gizmo: 'x' },
      "gadget 'g1'",
      oneEntry({ status: 'dead', authorWarn: true }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe('liveness-dead-property');
    expect(findings[0].message).toContain('liveness: dead');
    expect(findings[0].hint).toBe('Remove it — it is declared in the spec but not consumed at runtime.');
  });

  it('SYNTHETIC: an experimental entry with no authorHint/note gets an experimental default hint, never "Remove it"', () => {
    const findings = checkItemAgainstWarnMap(
      'gadget',
      { name: 'g1', gizmo: 'x' },
      "gadget 'g1'",
      oneEntry({ status: 'experimental' }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe('liveness-experimental-property');
    expect(findings[0].hint).not.toContain('Remove it');
  });

  // ── #14057: `live-elsewhere`, the fifth verdict — and the one whose wrong
  // branch is the most expensive. #13483 added the status to the ledger and
  // migrated `manifest.runtime` onto it (dead here by measurement, enforced by
  // the cloud marketplace publish gate); `describe()` was not taught it, so the
  // day any such row opts into `authorWarn` the author got a CRASH instead of
  // the advisory finding — and the `dead` fallthrough it replaced would have
  // been worse than the crash: "Remove it" about a key that is a live gate's
  // input. ────────────────────────────────────────────────────────────────
  it('SYNTHETIC: a live-elsewhere entry gets its OWN rule id and a keep-it hint — never the dead branch', () => {
    const findings = checkItemAgainstWarnMap(
      'gadget',
      { name: 'g1', gizmo: 'x' },
      "gadget 'g1'",
      oneEntry({ status: 'live-elsewhere', authorWarn: true }),
    );
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.rule).toBe('liveness-live-elsewhere-property');
    expect(f.rule).not.toBe('liveness-dead-property');
    // The message must not read as a dead verdict...
    expect(f.message).toContain('is enforced in a sibling repo');
    expect(f.message).not.toContain('liveness: dead');
    expect(f.message).not.toContain('has no runtime effect');
    // ...and the default hint must point at the enforcer, not at a delete key.
    expect(f.hint).not.toContain('Remove it');
    expect(f.hint.toLowerCase()).toContain('keep it');
    expect(f.hint).toContain('evidence');
  });

  it('SYNTHETIC: live-elsewhere shares the hint precedence — authorHint over the default, never the note', () => {
    const hintOf = (entry: Record<string, unknown>) =>
      checkItemAgainstWarnMap('gadget', { name: 'g1', gizmo: 'x' }, "gadget 'g1'", oneEntry(entry))[0].hint;
    expect(hintOf({ status: 'live-elsewhere', authorWarn: true, authorHint: 'H', note: 'N' })).toBe('H');
    expect(hintOf({ status: 'live-elsewhere', authorWarn: true, note: 'N' })).toContain('sibling repo');
    expect(hintOf({ status: 'live-elsewhere', authorWarn: true })).toContain('sibling repo');
  });

  // REAL LEDGER. Until #16094 this was the NEGATIVE control — "the fuse,
  // unlit": `shouldWarn()` admitted a `live-elsewhere` row only on an
  // `authorWarn` opt-in, and the shipped `manifest.runtime` row carries none,
  // so nothing reached the branch above. Decision batch #60, option A, lit it:
  // the verdict itself is the warning. The pin is turned around rather than
  // deleted, so a ledger change that empties the warned set for this verdict
  // goes red here by name.
  //
  // Anti-vacuity: `authorWarnedProperties('manifest')` would also be empty if
  // the ledger were unreadable, so the guard is that `shippedLedgerStatuses()`
  // sees `live-elsewhere` at all — the ONE row carrying it lives in that very
  // file, so seeing the status proves the file was read. The end-to-end half
  // of this verdict — and why `os lint` still cannot produce it — is the
  // `#16094` block at the bottom of this file.
  //
  // #27123 emptied that population: `manifest.runtime` flipped to `live` when
  // the boot-time loader for installed plugins began dispatching on the tier,
  // and no other row carries the verdict. So the shipped half now pins the
  // flip (the row is `live` and silent), and the fuse is shown lit on a
  // PLANTED row instead: a `live-elsewhere` row with no `authorWarn`, in a copy
  // of the shipped ledgers, read by the walk itself.
  it('REAL LEDGER: manifest.runtime left the verdict on #27123 — live, and not warned', () => {
    const ledger = JSON.parse(readFileSync(join(shippedLedgerDir(), 'manifest.json'), 'utf8'));
    expect(ledger.props.runtime.status).toBe('live');
    // Anti-vacuity: the manifest ledger was read, so its `dead` rows warn.
    expect(authorWarnedProperties('manifest').size).toBeGreaterThan(0);
    expect(authorWarnedProperties('manifest').has('runtime')).toBe(false);
  });

  it('PLANTED: a live-elsewhere row with no opt-in is warned, under its own rule id (the fuse, lit)', () => {
    const dir = ledgerDirWith((d) => writeLedger(d, 'field', { props: { synthElsewhereSlot: { status: 'live-elsewhere' } } }));
    expect(ledgerStatusesIn(dir).has('live-elsewhere')).toBe(true);
    const findings = lintLivenessPropertiesFromLedgerDir(dir, {
      objects: [{ name: 'widget', fields: [{ name: 'a', synthElsewhereSlot: true }] }],
    });
    expect(findings.map((f) => f.rule)).toEqual([LIVENESS_LIVE_ELSEWHERE_PROPERTY]);
    expect(findings[0].message).not.toContain('liveness: dead');
  });

  // ── COVERAGE (#14057): describe() answers for every status the ledgers ship.
  //
  // Patching one status is what let this card repeat #11384 — so the pin is
  // derived from the shipped rows rather than from a list somebody has to
  // remember to edit. A sixth status appearing in any ledger fails HERE, by
  // name, instead of waiting for an author to trip the sentinel throw.
  //
  // `live` is the one member that must NOT get a branch, and the source header
  // says why: an entry only reaches `describe()` once `shouldWarn()` has said
  // yes, so "`live` can in principle arrive here too (an entry marked
  // `authorWarn: true` on a `live` row would be a ledger authoring mistake, not
  // a user error)". A mistake in our own shipped data is exactly what the
  // sentinel is for, so `live` is asserted LOUD here rather than handled.
  it('COVERAGE: every status the shipped ledgers carry is answered by describe() — or is loud by design', () => {
    const shipped = shippedLedgerStatuses();
    // Anti-vacuity: an unreadable ledger dir returns the empty set, which would
    // pass every assertion below without measuring anything.
    expect(shipped.size).toBeGreaterThanOrEqual(4);
    // The verdicts `describe()` grades ride along with the shipped census: one
    // no shipped row carries today (`live-elsewhere`, since #27123) is still
    // answered here, so the day a row takes it again it cannot crash an author.
    const statuses = [...new Set([...shipped, 'dead', 'experimental', 'planned', 'live-elsewhere'])].sort();

    const rulesByStatus = new Map<string, string>();
    for (const status of statuses) {
      const run = () =>
        checkItemAgainstWarnMap('gadget', { name: 'g1', gizmo: 'x' }, "gadget 'g1'", oneEntry({ status, authorWarn: true }));
      if (status === 'live') {
        expect(run).toThrow(/live/);
        continue;
      }
      const findings = run();
      expect(findings, `status ${status} produced no finding`).toHaveLength(1);
      expect(findings[0].rule, `status ${status} has no rule id of its own`).toMatch(/^liveness-[a-z-]+-property$/);
      expect(findings[0].hint.length, `status ${status} has an empty hint`).toBeGreaterThan(0);
      rulesByStatus.set(status, findings[0].rule);
    }

    // #11384's lesson as an assertion: verdicts imply different author actions,
    // so no two of them may share a rule id.
    expect(new Set(rulesByStatus.values()).size).toBe(rulesByStatus.size);
  });

  // ── SYNTHETIC: the unknown-status boundary — loud, never silently `dead` ──
  it('SYNTHETIC: an unrecognised status fails LOUD, naming the status, instead of silently grading as dead', () => {
    expect(() =>
      checkItemAgainstWarnMap(
        'gadget',
        { name: 'g1', gizmo: 'x' },
        "gadget 'g1'",
        oneEntry({ status: 'quantum', authorWarn: true }),
      ),
    ).toThrow(/quantum/);
    // The message enumerates what describe() DOES know — #14057 is what happens
    // when that list falls behind the branches, so pin them equal.
    expect(() =>
      checkItemAgainstWarnMap(
        'gadget',
        { name: 'g1', gizmo: 'x' },
        "gadget 'g1'",
        oneEntry({ status: 'quantum', authorWarn: true }),
      ),
    ).toThrow(/'experimental' \| 'planned' \| 'dead' \| 'live-elsewhere'/);
  });

  it('SYNTHETIC: a `live` row mistakenly marked authorWarn also fails LOUD rather than being graded dead', () => {
    // Not a real shipped scenario (a `live` property should never carry
    // `authorWarn: true`) — but exactly the class of ledger-authoring mistake
    // the old silent fallthrough would have hidden by mislabelling it `dead`
    // too, which is why the boundary in `describe()` is status-based rather
    // than an `else if (status === 'planned') … else /* assume dead */`.
    expect(() =>
      checkItemAgainstWarnMap(
        'gadget',
        { name: 'g1', gizmo: 'x' },
        "gadget 'g1'",
        oneEntry({ status: 'live', authorWarn: true }),
      ),
    ).toThrow(/live/);
  });
});

// ── #11624: the warn set, exported so a second surface reads ONE verdict ──
//
// `os lint` runs this rule AND the CLI's i18n coverage walker in one pass. The
// walker demanded `flows.*` translation keys for a group whose row is `planned`
// + `authorWarn`, so omitting them drew `i18n/missing-flow` and authoring them
// drew `liveness-planned-property` — same run, same keys, opposite directions.
// The walker now asks THIS function which groups are warned instead of reading
// the same JSON a second time. These pins hold the two readings equal.
describe('authorWarnedProperties', () => {
  it('reports no translation group as warned now that `flows` is live (the set the CLI gate reads)', () => {
    // `flows` was the one warned group, and it went `live` once the runner read
    // both its halves. An equality, so the day a translation group acquires a
    // warn this goes red and the CLI's coverage gate is looked at with it.
    expect([...authorWarnedProperties('translation')]).toEqual([]);
    // The positive the empty answer needs, from the same reader in the same
    // process: the object's `dead` tombstone row (#23268) — a dead verdict warns.
    expect(authorWarnedProperties('object').has('externalSharingModel')).toBe(true);
  });

  it('can say no — a live group in the same ledger is absent', () => {
    // The negative half of the instrument, beside the positive above (a warned
    // `object` row): a set that swallowed everything or returned everything
    // would fail one of the two.
    const warned = authorWarnedProperties('translation');
    expect(warned.has('objects')).toBe(false);
    expect(warned.has('pages')).toBe(false);
    expect(warned.has('flows')).toBe(false);
  });

  it('agrees with the rule itself on every translation group — the anti-drift pin', () => {
    // The whole point of exporting this is that the demand side and the warn
    // side cannot disagree. With no translation group warned, a loop over the
    // exported set would assert nothing, so this asks over the WHOLE domain:
    // every top-level row the shipped `translation` ledger governs is authored
    // in one locale entry, and the groups the rule names must be exactly the
    // groups this set names, in both directions.
    const ledger = JSON.parse(readFileSync(join(shippedLedgerDir(), 'translation.json'), 'utf8'));
    const groups = Object.keys(ledger.props);
    expect(groups).toContain('flows');
    expect(groups.length).toBeGreaterThanOrEqual(10);
    const findings = lintLivenessProperties({
      translations: [{ 'zh-CN': Object.fromEntries(groups.map((g) => [g, { probe: { label: 'x' } }])) }],
    });
    const named = groups.filter((g) => findings.some((f) => f.message.includes(`sets \`${g}\``)));
    const exported = [...authorWarnedProperties('translation')].filter((p) => !p.includes('.'));
    expect(named.sort()).toEqual(exported.sort());
  });

  it('agrees with the rule itself on every object path it names — the same pin over a non-empty set', () => {
    // The direction the translation pin above cannot exercise today ("a path
    // this set reports but the rule stays silent on"), held on the type that
    // still has a warned row. `true` is authored because the rule warns on a
    // boolean only when it is true and on anything else when present.
    const warned = [...authorWarnedProperties('object')].filter((p) => !p.includes('.'));
    expect(warned.length).toBeGreaterThan(0);
    for (const path of warned) {
      const findings = lintLivenessProperties({ objects: [{ name: 'widget', [path]: true }] });
      expect(findings.map((f) => f.message).join('\n')).toContain(`sets \`${path}\``);
    }
  });

  it('returns the empty set for a type with no ledger, rather than throwing', () => {
    // The fail-quiet path both halves share for a type nothing governs: this
    // rule never asks about it and the CLI gates nothing. They go silent
    // together; the state that must never happen is one of them speaking alone.
    //
    // #19276 narrowed where that silence is acceptable, and only there: for one
    // of the types the rule DOES walk, a ledger that cannot be read is now
    // reported once by `lintLivenessProperties` (see the block below), because
    // silence about a governed type is indistinguishable from a clean bill of
    // health. This set still answers empty — a decision procedure returning a
    // set has no way to report a failed read — and `os lint` runs both halves
    // in one pass, so the run says it once rather than never.
    expect([...authorWarnedProperties('no-such-metadata-type')]).toEqual([]);
  });
});

// ── #19268 / #19276: the walk seam, and the ledger reads it makes ───────────
//
// Two findings, one file, one shape: an empty warn map silently kills a walk.
//
//   - #19268 — `lintLivenessProperties` puts the whole field loop behind
//     `if (fieldWarn.size > 0)`. `field.relatedListFilter` was the ONE
//     `authorWarn` row on `field.json` at any depth, so when #19187 correctly
//     flipped it `live` the loop stopped executing and #11385's
//     `if (!isRecord(field)) continue` guard became unreachable through the
//     public function — with no second warned field row anywhere to re-hang it
//     on, because the field walk reads `field.json` and nothing else.
//   - #19276 — `loadWarnMap` returned the same empty map for "this ledger
//     classifies nothing as warn-worthy" and for "there is no ledger", so
//     losing or corrupting one file under the shipped `liveness/` directory
//     switched every author warning for that type off in silence. One frame up
//     the directory-level failure is loud by construction (the rule returns
//     `[]` and its dependants go red): loud by directory, silent by file.
//
// Both blocks below drive the REAL rule against a COPY of the shipped ledger
// directory with one file changed. That is deliberately the same trade the
// array fan-out block above makes and states: assertions made through this seam say
// nothing about what the shipped ledgers classify — every other block in this
// file is still a contract test against the real ones — and in exchange no
// future ledger flip can empty them. The subject is the walker and the loader,
// and neither is a verdict that can move.
const tempLedgerDirs: string[] = [];

afterAll(() => {
  for (const dir of tempLedgerDirs) rmSync(dir, { recursive: true, force: true });
});

/** The directory the rule itself reads — resolved its way, never re-derived. */
function shippedLedgerDir(): string {
  const dir = resolveLivenessDir();
  if (!dir) {
    throw new Error(
      'the shipped liveness directory did not resolve; every assertion in this file depends on it',
    );
  }
  return dir;
}

/** A throwaway copy of the shipped ledger directory, with `mutate` applied to it. */
function ledgerDirWith(mutate: (dir: string) => void): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-liveness-ledgers-'));
  tempLedgerDirs.push(dir);
  cpSync(shippedLedgerDir(), dir, { recursive: true });
  mutate(dir);
  return dir;
}

const writeLedger = (dir: string, type: string, body: unknown) =>
  writeFileSync(join(dir, `${type}.json`), typeof body === 'string' ? body : JSON.stringify(body));

/**
 * A `field.json` whose only row is synthetic. `status: 'dead'` is explicit for
 * the same reason the array fan-out block above says it is: `describe()` throws on a status
 * it does not recognise, and this fixture asserts nothing about verdicts.
 */
const SYNTHETIC_FIELD_LEDGER = {
  props: {
    synthWarnedSlot: {
      status: 'dead',
      authorWarn: true,
      authorHint: 'synthetic (#19268) — this row exists only in a test ledger directory',
    },
  },
};

const fieldLedgerDir = () => ledgerDirWith((dir) => writeLedger(dir, 'field', SYNTHETIC_FIELD_LEDGER));

describe('the object/field walk, against a synthetic ledger directory (#19268)', () => {
  // The state that makes this block necessary, asserted rather than recalled.
  // While `field.json` warns on a STABLE subject (`externalId` since #25753),
  // the first assertion below names it, and the block above ("field walk: a malformed `fields`
  // array …") can take its real subject back — but this block keeps working
  // either way, which is the point.
  it('the SHIPPED field ledger warns on one stable subject at most — which is why the walk keeps a subject of its own', () => {
    // `picklist` was the last opted-in row (`planned` + `authorWarn`) and left
    // when the server began resolving picklist references (`live`). The last
    // `dead` row, `conditionalRequired`, warned on its own since #16094 — a
    // parse refused it first, so it was no subject for #11385 either — and left
    // on #25767 when its ≤16.x tombstone aged out of the shape (a strict-removed
    // key keeps no row). `mailAssociation` (#22870) opted in as
    // `planned` + `authorWarn` — the inbound-mail correspondent flag on an email
    // field, declared ahead of the mailbox ingest that reads it — and left this
    // set when that reader landed and the row flipped `live` (#22871): a
    // verdict that moved, so it was never a stable subject either.
    // `externalId` is the one row in the set: #25753 graded it `dead` (no upsert
    // reads it). It parses, so it is a stable subject the block above could take
    // back; this block keeps its synthetic slot so it does not move with the
    // next verdict. The synthetic slot below is warned by nothing shipped.
    // [#41414] `inlineEdit`, `inlineColumns` and `inlineAmountField` joined as
    // `dead` tombstone rows in 19.1.0, in ledger order around `externalId`. As
    // with `conditionalRequired`, the parse refuses each first, so none is a
    // subject the block above could take; they leave when the tombstones age
    // out of the shape. `inlineTitle` and `relatedListTitle` joined the same
    // way (#41414, PR 2b), in ledger order, and `relatedListColumns` after
    // them (#41415).
    expect([...authorWarnedProperties('field')]).toEqual([
      'inlineEdit', 'externalId', 'inlineTitle', 'inlineColumns', 'inlineAmountField', 'relatedListTitle',
      'relatedListColumns',
    ]);
    expect(
      lintLivenessProperties({
        objects: [{ name: 'widget', fields: [{ name: 'a', synthWarnedSlot: true }] }],
      }),
    ).toEqual([]);
  });

  it('runs the field walk and reports the authored field, where the public function reports nothing', () => {
    const findings = lintLivenessPropertiesFromLedgerDir(fieldLedgerDir(), {
      objects: [{ name: 'widget', fields: [{ name: 'a', synthWarnedSlot: true }] }],
    });
    expect(findings.map((f) => f.where)).toEqual(["object 'widget' · field 'a'"]);
    expect(findings[0].rule).toBe(LIVENESS_DEAD_PROPERTY);
    expect(findings[0].message).toContain('sets `synthWarnedSlot`');
    expect(findings[0].hint).toBe('synthetic (#19268) — this row exists only in a test ledger directory');
  });

  it('reaches every field of every object, not just the first of each', () => {
    const findings = lintLivenessPropertiesFromLedgerDir(fieldLedgerDir(), {
      objects: [
        { name: 'widget', fields: [{ name: 'a', synthWarnedSlot: true }, { name: 'b', synthWarnedSlot: true }] },
        { name: 'gadget', fields: [{ name: 'c', synthWarnedSlot: true }] },
      ],
    });
    expect(findings.map((f) => f.where)).toEqual([
      "object 'widget' · field 'a'",
      "object 'widget' · field 'b'",
      "object 'gadget' · field 'c'",
    ]);
  });

  // #11385, provable again. This is the assertion the card says was lost: with
  // the field loop gated off, a `null` field could not even be reached, so the
  // guard that skips it evaluated never. Driven from the seam the walk runs,
  // the malformed element is skipped AND the walk keeps going past it — the
  // two halves #11385 pairs on purpose, because a walk that aborts silently
  // passes a no-throw assertion just as well as one that recovers.
  it('#11385: skips a null element in `fields` and keeps walking past it', () => {
    const findings = lintLivenessPropertiesFromLedgerDir(fieldLedgerDir(), {
      objects: [{
        name: 'widget',
        fields: [null, { name: 'after_the_null', synthWarnedSlot: true }],
      }],
    });
    expect(findings.map((f) => f.where)).toEqual(["object 'widget' · field 'after_the_null'"]);
  });

  it('#11385: a null OBJECT does not stop the field walk on the objects after it', () => {
    const findings = lintLivenessPropertiesFromLedgerDir(fieldLedgerDir(), {
      objects: [null, { name: 'widget', fields: [{ name: 'a', synthWarnedSlot: true }] }],
    });
    expect(findings.map((f) => f.where)).toEqual(["object 'widget' · field 'a'"]);
  });

  it('is silent on fields that author no warned key — the walk running is not the walk warning', () => {
    const findings = lintLivenessPropertiesFromLedgerDir(fieldLedgerDir(), {
      objects: [{ name: 'widget', fields: [{ name: 'a', type: 'text', label: 'A' }] }],
    });
    expect(findings).toEqual([]);
  });
});

describe('a per-type ledger that could not be READ is reported once (#19276)', () => {
  // The load-bearing discrimination, both directions in one test: a ledger that
  // warns on nothing is a READING (silence is the right answer), and the same
  // type with no ledger at all is a FAULT (silence would be a lie). Before
  // #19276 these two produced byte-identical output.
  it('tells "this ledger warns on nothing" apart from "there is no ledger"', () => {
    const readsClean = ledgerDirWith((dir) =>
      writeLedger(dir, 'object', { props: { somethingLive: { status: 'live' } } }),
    );
    expect(lintLivenessPropertiesFromLedgerDir(readsClean, {})).toEqual([]);

    const missing = ledgerDirWith((dir) => rmSync(join(dir, 'object.json')));
    const findings = lintLivenessPropertiesFromLedgerDir(missing, {});
    expect(findings.map((f) => f.where)).toEqual(["liveness ledger 'object'"]);
    expect(findings[0].rule).toBe(LIVENESS_LEDGER_UNREADABLE);
  });

  it('a MISSING ledger names the type, the file and the remedy — on an empty stack, too', () => {
    const findings = lintLivenessPropertiesFromLedgerDir(
      ledgerDirWith((dir) => rmSync(join(dir, 'translation.json'))),
      {},
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('no ledger file was found for it');
    expect(findings[0].message).toContain('`translation.json`');
    expect(findings[0].message).toContain('every author warning for `translation` metadata is switched off');
    expect(findings[0].hint).toContain('@objectstack/spec');
  });

  it('an UNPARSEABLE ledger is reported too, and says so in different words', () => {
    const findings = lintLivenessPropertiesFromLedgerDir(
      ledgerDirWith((dir) => writeLedger(dir, 'translation', '{ "props": { broken')),
      {},
    );
    expect(findings.map((f) => f.where)).toEqual(["liveness ledger 'translation'"]);
    expect(findings[0].message).toContain('does not parse as a ledger');
    expect(findings[0].message).not.toContain('no ledger file was found');
  });

  // A document that PARSES but is not a ledger is the same failed read, and the
  // `null` case is also a throw the old code could take: `ledger.props` off a
  // parsed `null` is a TypeError, through the one input an author cannot
  // influence — our own shipped data — against a rule that promises never to
  // throw.
  it('a ledger that parses to something that is not a ledger is a fault, never a throw', () => {
    for (const document of ['null', '[]', '"a string"', '42', '{}']) {
      const findings = lintLivenessPropertiesFromLedgerDir(
        ledgerDirWith((dir) => writeLedger(dir, 'view', document)),
        {},
      );
      expect(findings.map((f) => f.where)).toEqual(["liveness ledger 'view'"]);
    }
  });

  it('reports the fault ONCE per run, not once per authored item', () => {
    const findings = lintLivenessPropertiesFromLedgerDir(
      ledgerDirWith((dir) => rmSync(join(dir, 'agent.json'))),
      { agents: [{ name: 'ag1' }, { name: 'ag2' }, { name: 'ag3' }] },
    );
    expect(findings.filter((f) => f.rule === LIVENESS_LEDGER_UNREADABLE)).toHaveLength(1);
  });

  it('keeps walking the types whose ledgers ARE readable, and puts the fault first', () => {
    // tool.outputSchema is a real `experimental` row, so this proves the fault
    // does not abort the pass: one type is dark, the rest still enforce, and
    // the line that explains the darkness is the one a reader meets first.
    const findings = lintLivenessPropertiesFromLedgerDir(
      ledgerDirWith((dir) => rmSync(join(dir, 'object.json'))),
      { tools: [{ name: 't1', outputSchema: { type: 'object' } }] },
    );
    expect(findings.map((f) => f.rule)).toEqual([LIVENESS_LEDGER_UNREADABLE, LIVENESS_EXPERIMENTAL_PROPERTY]);
    expect(findings[0].where).toBe("liveness ledger 'object'");
  });

  // Anti-vacuity control for every assertion above: on an INTACT copy of the
  // shipped directory the fault channel is silent, so a test that expects one
  // fault is reading the file it removed and not a permanent noise floor. The
  // second half says the same of the real directory through the public
  // function, which is what ships.
  it('an intact ledger directory raises no fault at all — the control', () => {
    expect(lintLivenessPropertiesFromLedgerDir(ledgerDirWith(() => {}), {})).toEqual([]);
    expect(
      lintLivenessProperties({}).filter((f) => f.rule === LIVENESS_LEDGER_UNREADABLE),
    ).toEqual([]);
  });
});

// ── #16094: both remaining rule ids, produced against the SHIPPED ledgers ────
//
// Decision batch #60, option A: a `dead` or `live-elsewhere` verdict is itself
// the author-facing warning. Before it, `liveness-dead-property` and
// `liveness-live-elsewhere-property` were unreachable — `describe()` mapped
// both verdicts, but not one `dead` or `live-elsewhere` row opted into
// `authorWarn`, so `shouldWarn()` never let either through. #14057 fixed the
// mapping and not the reach; nothing went red, because nothing tested the reach.
// These pins test it, against the real ledgers, so a ledger change that leaves
// either id with no reachable row fails here by name.
describe('the dead and live-elsewhere verdicts warn on their own (#16094)', () => {
  // The `view` container's own `name` / `label` are `dead` rows (Studio
  // enumerates view items, never the aggregated container, so nothing draws or
  // keys on them) that an author really writes: the fixture parses through the
  // shipped `ViewSchema`, so neither key is a tombstone. If either row changes
  // verdict, re-subject this pin to another `dead` row of a type the walk
  // visits; if none is left, the rule id is unreachable again and that is what
  // this pin exists to say. (It was re-subjected here when
  // `permission.rowLevelSecurity.label` / `.description` went `live`, #20299.)
  const list = (object: string) => ({
    type: 'grid',
    data: { provider: 'object', object },
    columns: [{ field: 'name' }],
  });
  const views = [
    // The first container authors neither dead key, so the findings below can
    // only come from the second: the collection walk reaches past index 0.
    { object: 'fx_account', list: list('fx_account') },
    { name: 'fx_contact', label: 'Contacts', object: 'fx_contact', list: list('fx_contact') },
  ];

  it('the fixture is authorable — it parses through the shipped schema (the keys are not tombstones)', () => {
    for (const view of views) expect(ViewSchema.safeParse(view).success, view.object).toBe(true);
  });

  it('END TO END: an authored dead key produces liveness-dead-property, and the live keys beside it stay silent', () => {
    const findings = lintLivenessProperties({ views });
    expect(ruleOf(findings, 'name')).toBe(LIVENESS_DEAD_PROPERTY);
    expect(ruleOf(findings, 'label')).toBe(LIVENESS_DEAD_PROPERTY);
    // `live` is silent — same container, same ledger load, so this is a
    // verdict and not a walk that never ran.
    for (const live of ['object', 'list.type', 'list.data', 'list.columns']) {
      expect(ruleOf(findings, live), live).toBeUndefined();
    }
    expect(findings.map((f) => f.where)).toEqual(["view 'fx_contact'", "view 'fx_contact'"]);
  });

  // The control the triage notes asked for: a TOMBSTONED key is still refused
  // at parse, so every door that parses stops before this rule. What the flip
  // adds for such a key is the rule's verdict when it IS handed an unparsed
  // stack (the `#7176` pin above), not a second report at a parsing door.
  it('CONTROL: a tombstoned dead key is refused at parse by the shipped schema', () => {
    // `filterableFields` (17.x, #20925) is the control since #25767: `striped`
    // was the 16.x one and its tombstone has aged out — it is still refused,
    // but as a strict unknown key on `list`, not at its own path.
    const parsed = ViewSchema.safeParse({
      object: 'fx_account',
      list: { type: 'grid', filterableFields: ['name'], data: { provider: 'object', object: 'fx_account' }, columns: [{ field: 'name' }] },
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => i.path.join('.'))).toContain('list.filterableFields');
  });

  // `manifest.runtime` was the one `live-elsewhere` row until #27123 flipped
  // it to `live` (pinned in the #14057 block above, beside the PLANTED row
  // that shows the verdict admitted without an opt-in). `describe()` mapping
  // the verdict to its own rule id with a keep-it reading is asserted here on
  // a row of the shape that row had.
  it('a live-elsewhere row is graded liveness-live-elsewhere-property', () => {
    const row = { status: 'live-elsewhere' };
    const findings = checkItemAgainstWarnMap('manifest', { runtime: 'sandbox' }, 'manifest', [['runtime', row]]);
    expect(findings.map((f) => f.rule)).toEqual([LIVENESS_LIVE_ELSEWHERE_PROPERTY]);
    expect(findings[0].message).not.toContain('liveness: dead');
  });

  // ⚠️ The END-TO-END half the ruling asked for does not exist yet, and this
  // pin says so rather than hiding it: no walk in `lintLivenessProperties`
  // visits `manifest` (it is neither in TYPE_COLLECTIONS nor one of the bespoke
  // walks — `stack.manifest` is a single object, not a collection), so `os
  // lint` produces `liveness-live-elsewhere-property` for no stack. The same
  // absence is why this flip does not surface `manifest.integrity`, a `dead`
  // row whose map `os plugin publish` reads and refuses on — a warning there
  // would call a key inert while a gate acts on it. Adding a manifest walk turns
  // this red; re-judge `manifest.integrity`'s verdict before turning it green.
  it('the walk visits no manifest, so neither manifest row reaches an author through this rule', () => {
    const findings = lintLivenessProperties({
      manifest: { id: 'com.example.fx', version: '1.0.0', runtime: 'sandbox', integrity: { 'index.js': 'sha256-x' } },
    });
    expect(ruleOf(findings, 'runtime')).toBeUndefined();
    expect(ruleOf(findings, 'integrity')).toBeUndefined();
  });
});

// ── #16094, the author-facing half: a verdict-triggered row never shows its note ──
//
// A row admitted ONLY by the ruled verdicts (`dead` / `live-elsewhere`, no
// `authorWarn`) never chose to address an author, and its `note` is maintainer
// evidence — measured across the shipped ledgers when the ruling landed, 80 of
// the 105 newly warned entries' notes cite a tracker id, and three of the four
// an author can reach say the row was deliberately not warned. AGENTS.md keeps
// tracker numbers out of anything an author is shown. So such a row shows its
// `authorHint`, else the verdict's default hint. The same rule holds for every
// other row class (an opted-in `planned`/`dead`/`live-elsewhere` row and an
// `experimental` row), pinned below (#21096).
describe('the hint a warned row shows an author (#16094, #21096)', () => {
  type ShippedRow = { type: string; path: string; entry: Record<string, unknown> };

  /** Every shipped row at the depth the warn map reads: every level of `children` (#26146). */
  function shippedRows(): ShippedRow[] {
    const rows: ShippedRow[] = [];
    const dir = shippedLedgerDir();
    const isRow = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
    const walk = (type: string, entries: unknown, prefix: string) => {
      for (const [key, entry] of Object.entries(isRow(entries) ? entries : {})) {
        if (!isRow(entry)) continue;
        const path = prefix ? `${prefix}.${key}` : key;
        walk(type, entry.children, path);
        rows.push({ type, path, entry });
      }
    };
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
      walk(file.replace(/\.json$/, ''), JSON.parse(readFileSync(join(dir, file), 'utf8')).props, '');
    }
    return rows;
  }

  /** An item that authors exactly `path`, at any depth. */
  const itemAuthoring = (path: string): Record<string, unknown> => {
    const nested = path.split('.').reduceRight<unknown>((value, seg) => ({ [seg]: value }), 'x');
    return { name: 'probe', ...(nested as Record<string, unknown>) };
  };

  const hintFor = (row: ShippedRow) => {
    const findings = checkItemAgainstWarnMap(row.type, itemAuthoring(row.path), `${row.type} 'probe'`, [[row.path, row.entry]]);
    expect(findings, `${row.type}/${row.path} produced no finding`).toHaveLength(1);
    return findings[0].hint;
  };

  const TRACKER_ID = /#\d+/;
  const gizmoEntry = (entry: Record<string, unknown>) => new Map([['gizmo', entry]]);

  it('REAL LEDGER: no verdict-triggered row shows its note, and no such hint carries a tracker id', () => {
    const triggered = shippedRows().filter(
      (r) => r.entry.authorWarn !== true && (r.entry.status === 'dead' || r.entry.status === 'live-elsewhere'),
    );
    // Anti-vacuity: the `dead` verdict is present, and at least one of these
    // notes DOES carry a tracker id — so the leak this pin forbids is a real
    // one. No shipped row is `live-elsewhere` since #27123; such a row joins
    // this loop the day one ships, and the verdict's hint precedence is pinned
    // SYNTHETIC in the #14057 block.
    expect(triggered.some((r) => r.entry.status === 'dead')).toBe(true);
    expect(triggered.some((r) => typeof r.entry.note === 'string' && TRACKER_ID.test(r.entry.note))).toBe(true);
    for (const row of triggered) {
      const hint = hintFor(row);
      const where = `${row.type}/${row.path}`;
      if (typeof row.entry.authorHint === 'string') {
        expect(hint, where).toBe(row.entry.authorHint);
      } else if (typeof row.entry.note === 'string') {
        expect(hint, where).not.toBe(row.entry.note);
      }
      expect(TRACKER_ID.test(hint), `${where} hint carries a tracker id`).toBe(false);
    }
  });

  it('REAL LEDGER: no opted-in or experimental row shows its note either, and none without an authorHint carries a tracker id', () => {
    // A `live` row that opts in is outside this population: `describe()` throws
    // on it (the COVERAGE pin above holds that it stays loud).
    const warned = shippedRows().filter(
      (r) => (r.entry.authorWarn === true || r.entry.status === 'experimental') && r.entry.status !== 'live',
    );
    // Anti-vacuity: an experimental row without an authorHint and with a note
    // exists, so the leak this pin forbids is a real one. No shipped row opts in
    // with `authorWarn` any more: #23268 retired `object.externalSharingModel`,
    // and #23710 flipped the last one, `page.print`, `live`. So the CONTROL
    // branch below may find no shipped row, and both opt-in classes (with an
    // authorHint and without) are held by the SYNTHETIC case after this one.
    const leakers = (pred: (r: ShippedRow) => boolean) =>
      warned.filter((r) => pred(r) && r.entry.authorHint === undefined && typeof r.entry.note === 'string');
    expect(leakers((r) => r.entry.status === 'experimental').length).toBeGreaterThan(0);
    expect(leakers((r) => typeof r.entry.note === 'string' && TRACKER_ID.test(r.entry.note as string)).length).toBeGreaterThan(0);
    for (const row of warned) {
      const where = `${row.type}/${row.path}`;
      const hint = hintFor(row);
      if (typeof row.entry.authorHint === 'string') {
        expect(hint, where).toBe(row.entry.authorHint); // CONTROL: the authored hint, exactly
      } else {
        expect(hint, where).not.toBe(row.entry.note);
        expect(TRACKER_ID.test(hint), `${where} hint carries a tracker id`).toBe(false);
      }
    }
  });

  it('SYNTHETIC: authorHint wins, otherwise the verdict default — for every row class, never the note', () => {
    const hintOf = (entry: Record<string, unknown>) =>
      checkItemAgainstWarnMap('gadget', { name: 'g1', gizmo: 'x' }, "gadget 'g1'", gizmoEntry(entry))[0].hint;
    const deadDefault = hintOf({ status: 'dead' });
    const elsewhereDefault = hintOf({ status: 'live-elsewhere' });
    const plannedDefault = hintOf({ status: 'planned', authorWarn: true });
    const experimentalDefault = hintOf({ status: 'experimental' });
    const NOTE = 'N #123';
    // Verdict-triggered, with or without the opt-in: the default, never the note.
    expect(hintOf({ status: 'dead', note: NOTE })).toBe(deadDefault);
    expect(hintOf({ status: 'live-elsewhere', note: NOTE })).toBe(elsewhereDefault);
    expect(hintOf({ status: 'dead', authorWarn: true, note: NOTE })).toBe(deadDefault);
    expect(hintOf({ status: 'live-elsewhere', authorWarn: true, note: NOTE })).toBe(elsewhereDefault);
    // Opted-in planned and experimental rows: the default, never the note.
    expect(hintOf({ status: 'planned', authorWarn: true, note: NOTE })).toBe(plannedDefault);
    expect(hintOf({ status: 'experimental', note: NOTE })).toBe(experimentalDefault);
    expect(hintOf({ status: 'experimental', authorWarn: true, note: NOTE })).toBe(experimentalDefault);
    for (const hint of [deadDefault, elsewhereDefault, plannedDefault, experimentalDefault]) {
      expect(hint).not.toMatch(/#\d+/);
    }
    // Control: an authorHint is printed exactly, note or no note.
    for (const status of ['dead', 'live-elsewhere', 'planned', 'experimental']) {
      expect(hintOf({ status, authorWarn: true, authorHint: 'H', note: NOTE }), status).toBe('H');
      expect(hintOf({ status, authorWarn: true, authorHint: 'H' }), status).toBe('H');
    }
  });

  it('END TO END: the authored dead view-container keys show the dead default hint, not the ledger note', () => {
    const ledger = JSON.parse(readFileSync(join(shippedLedgerDir(), 'view.json'), 'utf8'));
    const findings = lintLivenessProperties({
      views: [{ name: 'fx_contact', label: 'Contacts', object: 'fx_contact' }],
    });
    const deadDefault = checkItemAgainstWarnMap('gadget', { name: 'g1', gizmo: 'x' }, "gadget 'g1'", gizmoEntry({ status: 'dead' }))[0].hint;
    for (const key of ['name', 'label']) {
      const f = findings.find((x) => x.message.includes(`sets \`${key}\``));
      expect(f, key).toBeDefined();
      expect(f!.hint, key).not.toBe(ledger.props[key].note);
      expect(f!.hint, key).toBe(deadDefault);
    }
  });
});

// ── #21127: the shipped ledgers carry no warned `live` row ──
//
// `mapping.connectorSource` was re-graded `live` with its `authorWarn` kept, so
// `describe()` threw its ledger-integrity error (asserted LOUD by design in
// the COVERAGE block above) and `os validate` / `os lint` exited 1 on every
// stack that authored the binding. The row now carries no warning, and
// `check:liveness` refuses the combination at every depth; these pins hold the
// author's side of it against the REAL ledgers.
describe('#21127 — a stack authoring `mapping.connectorSource` lints clean, and a warned `planned` row still warns', () => {
  // The card's fixture: one object, one mapping that authors the binding.
  const FX_ACCOUNT = {
    name: 'fx_account',
    label: 'Account',
    fields: { name: { type: 'text', label: 'Name' }, external_id: { type: 'text', label: 'External ID' } },
  };
  const FX_PULL = {
    name: 'fx_account_pull',
    label: 'Account pull',
    sourceFormat: 'json',
    targetObject: 'fx_account',
    mode: 'upsert',
    fieldMapping: [
      { source: 'id', target: 'external_id', transform: 'none' },
      { source: 'name', target: 'name', transform: 'none' },
    ],
    connectorSource: { connector: 'crm_api', action: 'request' },
  };

  it('REAL LEDGER: the card\'s fixture lints without throwing, and nothing is said about the live binding', () => {
    expect(authorWarnedProperties('mapping').has('connectorSource')).toBe(false);
    const findings = lintLivenessProperties({ objects: [FX_ACCOUNT], mappings: [FX_PULL] });
    expect(findings.filter((f) => f.message.includes('connectorSource'))).toEqual([]);
    // Anti-vacuity: an unreadable ledger also yields no finding, and says so
    // under its own rule id — which must not be what made this quiet.
    expect(findings.filter((f) => f.rule === LIVENESS_LEDGER_UNREADABLE)).toEqual([]);
  });

  it('PLANTED (the control): a `planned` row with `authorWarn` still warns, in the same call', () => {
    // No shipped row carries `planned` + `authorWarn` any more: the last one,
    // `page.print`, went `live` with the console's print rendering (#23710;
    // `object.externalSharingModel` held this control before #23268 retired
    // it). So the legal shape is planted, through the same ledger seam.
    const findings = lintWithPlantedGroup({
      objects: [FX_ACCOUNT],
      mappings: [FX_PULL],
      translations: [{ 'zh-CN': { [SYNTH_WARNED_GROUP]: synthWarnedGroup } }],
    });
    const planned = findings.filter((f) => f.rule === 'liveness-planned-property');
    expect(planned.map((f) => f.message).join(' | ')).toContain(`\`${SYNTH_WARNED_GROUP}\``);
    expect(findings.filter((f) => f.message.includes('connectorSource'))).toEqual([]);
  });
});

// #23710: `page.print` was `planned` + `authorWarn`, so every compile of a page
// declaring `print` told its author that printing the page prints the screen
// layout. The console's `PageRenderer` applies the declaration through
// objectui's `buildPagePrintStylesheet` at the `.objectui-sha` pin, so the row
// is `live` and the warning is gone.
describe('#23710 — a page declaring `print` lints without a planned-property warning', () => {
  it('REAL LEDGER: no finding names `print`, in a call that still warns', () => {
    expect(authorWarnedProperties('page').has('print')).toBe(false);
    const findings = lintLivenessProperties({
      objects: [{ name: 'widget', externalSharingModel: 'read' }],
      pages: [{
        name: 'invoice_print',
        print: { paperSize: 'A4', margins: { top: 15 }, pageNumbers: true, repeatTableHeaders: true },
      }],
    });
    expect(findings.filter((f) => f.rule === 'liveness-planned-property')).toEqual([]);
    expect(findings.filter((f) => f.message.includes('`print'))).toEqual([]);
    // Anti-vacuity: the same call, the same ledger load, still raises the
    // object's `dead` tombstone row, so the silence is a reading.
    expect(findings.filter((f) => f.message.includes('externalSharingModel'))).toHaveLength(1);
    expect(findings.filter((f) => f.rule === LIVENESS_LEDGER_UNREADABLE)).toEqual([]);
  });
});

// [#22161] Slice 19: the ledger-fault `fix:` line is one remedy line; that it
// is a packaging fault and what the rule's silence means is the explanation's.
describe('[#22161] one-line fix — liveness-ledger-unreadable', () => {
  it('a missing and an unreadable ledger both print the one remedy line, and `os explain` carries the rest', () => {
    const missing = lintLivenessPropertiesFromLedgerDir(ledgerDirWith((dir) => rmSync(join(dir, 'object.json'))), {});
    const unreadable = lintLivenessPropertiesFromLedgerDir(
      ledgerDirWith((dir) => writeFileSync(join(dir, 'object.json'), '{ not json')),
      {},
    );
    const hints = [...missing, ...unreadable].filter((f) => f.rule === LIVENESS_LEDGER_UNREADABLE).map((f) => f.hint);
    expect(hints).toEqual([
      'Reinstall or repair `@objectstack/spec` so its `liveness/` directory ships intact.',
      'Reinstall or repair `@objectstack/spec` so its `liveness/` directory ships intact.',
    ]);
    const text = explainRule(LIVENESS_LEDGER_UNREADABLE)!.paragraphs.join('\n');
    for (const fact of ['packaging fault in the platform, not an authoring error', 'silence about that type means nothing', 'once per run']) {
      expect(text, fact).toContain(fact);
    }
  });
});

// ── #26146: the warn map and the status census read every depth of `children` ──
//
// Both walks used to stop one `children` level down, while the ledgers had grown
// rows two and three levels down (the dashboard's `widgets.chartConfig.*`, the
// app's `navigation.dataSource.read.*`). None of them reached the warn map or
// the vocabulary census. The shipped deep rows carry no `authorWarn`, and every
// status they carry also appears at a shallower depth, so the opt-in and the
// census are each held through a planted copy of the ledger directory; the
// verdict-triggered half is held against the real dashboard ledger.
describe('#26146 — ledger rows below the child level are graded and counted', () => {
  const board = (widget: Record<string, unknown>) => ({
    dashboards: [{
      name: 'sales_overview',
      label: 'Sales',
      widgets: [
        { id: 'first', type: 'metric', dataset: 'orders', values: ['total'] },
        { id: 'second', type: 'bar', dataset: 'orders', values: ['total'], ...widget },
      ],
    }],
  });

  it('REAL LEDGER: the dead `widgets.chartConfig.*` rows, two levels down, are graded dead on an unparsed stack', () => {
    const warned = authorWarnedProperties('dashboard');
    const findings = lintLivenessProperties(board({
      chartConfig: { type: 'bar', xAxis: 'region', yAxis: 'total', series: ['total'], title: 'Pipeline' },
    }));
    for (const key of ['type', 'xAxis', 'yAxis', 'series']) {
      const path = `widgets.chartConfig.${key}`;
      expect(warned.has(path), path).toBe(true);
      // The second widget is the one authoring it, so the array fan-out is in the path too.
      expect(ruleOf(findings, path), path).toBe(LIVENESS_DEAD_PROPERTY);
    }
    // Control: a live sibling on the same carrier stays silent in the same call.
    expect(warned.has('widgets.chartConfig.title')).toBe(false);
    expect(ruleOf(findings, 'widgets.chartConfig.title')).toBeUndefined();
  });

  /** The shipped `dashboard.json`, with a synthetic subtree planted under `widgets`. */
  const plantedDashboardLedgerDir = () => ledgerDirWith((dir) => {
    const ledger = JSON.parse(readFileSync(join(dir, 'dashboard.json'), 'utf8'));
    ledger.props.widgets.children.synthNest = {
      status: 'live',
      children: {
        // Depth 2: the card's case, a `dead` row with `authorWarn`.
        deadOptIn: { status: 'dead', authorWarn: true },
        deeper: {
          status: 'live',
          children: {
            // Depth 3: `planned` warns ONLY through the opt-in, so this pair
            // shows the opt-in itself reaches this deep, not just the verdict.
            plannedOptIn: { status: 'planned', authorWarn: true },
            plannedQuiet: { status: 'planned' },
          },
        },
      },
    };
    writeLedger(dir, 'dashboard', ledger);
  });

  it('PLANTED: a dead row with authorWarn two levels down warns, and an opted-in planned row three levels down warns too', () => {
    const findings = lintLivenessPropertiesFromLedgerDir(plantedDashboardLedgerDir(), board({
      synthNest: { deadOptIn: 'x', deeper: { plannedOptIn: 'x', plannedQuiet: 'x' } },
    }));
    expect(findings.filter((f) => f.rule === LIVENESS_LEDGER_UNREADABLE)).toEqual([]);
    expect(ruleOf(findings, 'widgets.synthNest.deadOptIn')).toBe(LIVENESS_DEAD_PROPERTY);
    expect(ruleOf(findings, 'widgets.synthNest.deeper.plannedOptIn')).toBe('liveness-planned-property');
    expect(ruleOf(findings, 'widgets.synthNest.deeper.plannedQuiet')).toBeUndefined();
    // The live containers on the way down warn on nothing.
    expect(ruleOf(findings, 'widgets.synthNest')).toBeUndefined();
    expect(ruleOf(findings, 'widgets.synthNest.deeper')).toBeUndefined();
  });

  it('PLANTED: a status word used only two or three levels down reaches the vocabulary census', () => {
    const dir = ledgerDirWith((d) => {
      const ledger = JSON.parse(readFileSync(join(d, 'dashboard.json'), 'utf8'));
      ledger.props.widgets.children.synthNest = {
        status: 'live',
        children: {
          atDepthTwo: { status: 'synth-depth-two' },
          deeper: { status: 'live', children: { atDepthThree: { status: 'synth-depth-three' } } },
        },
      };
      writeLedger(d, 'dashboard', ledger);
    });
    const planted = ledgerStatusesIn(dir);
    expect(planted.has('synth-depth-two')).toBe(true);
    expect(planted.has('synth-depth-three')).toBe(true);
    // Control: the shipped census is this same walk over the shipped directory,
    // and neither planted word is in it.
    const shipped = shippedLedgerStatuses();
    expect([...ledgerStatusesIn(shippedLedgerDir())].sort()).toEqual([...shipped].sort());
    expect(shipped.has('synth-depth-two')).toBe(false);
    expect(shipped.has('synth-depth-three')).toBe(false);
  });
});

// ── #26548: a report's period and export are declared before the renderer reads them ──
//
// `report` joined TYPE_COLLECTIONS with its ledger's first warned rows:
// `dateRange` and `exportOptions` shipped `planned` + `authorWarn` until the
// Console report page read them. Both are `live` since #25873's renderer
// slices (the report page draws its period chip and its Export control), so
// each warning pin turned red at its flip ON PURPOSE and both are re-subjected
// to the silence. Both keys are authored beside a property that still warns
// (`object.externalSharingModel`, `dead`) in the SAME call: one ledger load,
// one warning, so the silence is a reading and not a lint that stopped loading
// ledgers (which also answers []).
describe('report period, export and reader filters (#26548, #46446 — live, read by the report renderer)', () => {
  const LIT = { objects: [{ name: 'widget', externalSharingModel: 'read' }] };
  const report = (extra: Record<string, unknown> = {}) => ({
    reports: [{ name: 'pipeline', label: 'Pipeline', type: 'summary', dataset: 'sales', rows: ['stage'], values: ['revenue'], ...extra }],
  });

  it('is silent on an authored `dateRange`, `exportOptions` and `userFilters` — each row is `live`, cites the renderer, and carries no author warning', () => {
    const findings = lintLivenessProperties({ ...LIT, ...report({ dateRange: { dimension: 'close_date' }, exportOptions: { formats: ['csv'] }, userFilters: { dimensions: ['account'] } }) });
    expect(ruleOf(findings, 'externalSharingModel')).toBe(LIVENESS_DEAD_PROPERTY);
    expect(findings.filter((f) => /`(dateRange|exportOptions|userFilters)`/.test(f.message))).toEqual([]);
    const props = JSON.parse(readFileSync(join(shippedLedgerDir(), 'report.json'), 'utf8')).props;
    // Anti-vacuity: each row is the shape this silence pin exists for.
    for (const [key, evidence] of [
      ['dateRange', 'ui/packages/plugin-report/src/ReportDateRange.tsx#reportTimeWindow'],
      ['exportOptions', 'ui/packages/plugin-report/src/ReportExport.tsx#ReportExportControl'],
      ['userFilters', 'ui/packages/plugin-report/src/ReportUserFilters.tsx#useReportUserFilters'],
    ] as const) {
      expect(props[key].status).toBe('live');
      expect(props[key]).not.toHaveProperty('authorWarn');
      expect(props[key]).not.toHaveProperty('authorHint');
      expect(props[key].evidence).toContain(evidence);
    }
  });

  it('CONTROL — a report declaring none of the keys draws no warning', () => {
    expect(lintLivenessProperties(report())).toEqual([]);
  });
});

// ── #26619: a greyed action's reason, declared spec-first, now read by the console ──
//
// `disabledReason` shipped `planned` + `authorWarn` with the spec half (#26786)
// and is `live` since the console half: the greyed-action readers show it. The
// warning pin turned red at that flip ON PURPOSE and is re-subjected to the
// silence — a `live` row never warns. The key is authored beside a property
// that still warns (`object.externalSharingModel`, `dead`) in the SAME call:
// one ledger load, one warning, so the silence is a reading and not a lint
// that stopped loading ledgers (which also answers []).
describe('action disabled reason (#26619 — live, read by the console)', () => {
  const LIT = { objects: [{ name: 'widget', externalSharingModel: 'read' }] };
  const action = (extra: Record<string, unknown> = {}) => ({
    actions: [{ name: 'submit_for_approval', label: 'Submit for approval', objectName: 'clm_contract', disabled: "record.legal_review_status != 'approved'", ...extra }],
  });

  it('is silent on an authored `disabledReason` — the row is `live`, cites the console readers, and carries no author warning', () => {
    const findings = lintLivenessProperties({ ...LIT, ...action({ disabledReason: 'An approved legal review is required first.' }) });
    expect(ruleOf(findings, 'externalSharingModel')).toBe(LIVENESS_DEAD_PROPERTY);
    expect(ruleOf(findings, 'disabledReason')).toBeUndefined();
    const row = JSON.parse(readFileSync(join(shippedLedgerDir(), 'action.json'), 'utf8')).props.disabledReason;
    // Anti-vacuity: the row is the shape this pin now exists for.
    expect(row.status).toBe('live');
    expect(row).not.toHaveProperty('authorWarn');
    expect(row).not.toHaveProperty('authorHint');
    expect(row.evidence).toContain('ui/packages/components/src/renderers/layout/containers.tsx#disabledReasonFor');
  });
});
