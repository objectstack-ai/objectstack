// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The declared-rule grant backfill: once per declared-rule version, in the
 * background after `kernel:listening`, never on the boot's critical path.
 *
 * ## What it is for
 *
 * A declared sharing rule (ADR-0131 D2) materialises its grants through the
 * per-record write hooks. Rows those hooks never reached are the rows written
 * before the rule existed or before its hooks were bound: the records already
 * in the database when a release that ships the rule, or changes it, first
 * boots. This pass grants them. It reconciles each declared rule across every
 * organization in one paged pass (`declared-rule-reconcile.ts`).
 *
 * ## Once per version, not once per boot
 *
 * The version is a hash of what the rule grants: its name, object, criteria,
 * recipient, access level and whether it is active ({@link declaredRuleVersion}).
 * When the pass completes for a rule in every organization it is served in,
 * the version is recorded in `sys_sharing_rule_backfill`. A boot whose
 * declaration hashes to the recorded version runs nothing for that rule. A
 * pass that leaves an organization unreconciled records nothing, so the next
 * boot runs it again.
 *
 * There is deliberately no every-boot reconcile of declared rules any more.
 * Records written while the server runs are reconciled by the write hooks, and
 * an organization created after boot is served by the same hooks
 * (`addDeclaredRuleScope`). A declared rule switched off or on through the
 * activation ledger is reconciled by the activation hook, in the request that
 * flips it.
 *
 * ## While it is pending
 *
 * The boot does not wait for it. Until it reaches a record, that record's
 * assignee simply holds no grant from the rule: the sharing gates read only
 * the grants that exist, so a pending pass can make a read narrower than it
 * will be, never wider. A rule whose version changed keeps its earlier grants
 * until the pass reconciles them; a change that removes access is therefore
 * applied shortly after the boot rather than at it.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import type { SharingRuleReconcilePassResult } from './sharing-rule-service.js';

/** The object the completed versions are recorded in. */
export const DECLARED_RULE_BACKFILL_OBJECT = 'sys_sharing_rule_backfill';

const SYSTEM_CTX = { isSystem: true } as const;

/** JSON with object keys sorted, so equal declarations hash equally. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * The version of a declared rule: a hash of every part of the declaration
 * that decides which grants it materialises. A label or a description does
 * not, so editing one does not re-run the pass.
 */
export function declaredRuleVersion(rule: DeclaredSharingRule): string {
  return bytesToHex(sha256(utf8ToBytes(canonical({
    name: rule.name,
    object: rule.object,
    criteria: rule.criteria,
    recipientType: rule.recipientType,
    recipientId: rule.recipientId,
    accessLevel: rule.accessLevel,
    active: rule.active,
  }))));
}

export interface DeclaredRuleBackfillEngine {
  find(object: string, options?: any): Promise<any[]>;
  insert(object: string, data: any, options?: any): Promise<any>;
  update(object: string, idOrData: any, dataOrOptions?: any, options?: any): Promise<any>;
}

export interface DeclaredRuleBackfillRules {
  listDeclaredRules(): Promise<DeclaredSharingRule[] | null>;
  reconcileDeclaredRule(
    name: string,
    options: { shouldStop?: () => boolean },
  ): Promise<SharingRuleReconcilePassResult | null>;
}

export interface DeclaredRuleBackfillLogger {
  info?: (msg: string, meta?: any) => void;
  warn?: (msg: string, meta?: any) => void;
}

export interface DeclaredRuleBackfillReport {
  /** Rules reconciled, their version recorded. */
  completed: string[];
  /** Rules whose recorded version matched: nothing ran. */
  current: string[];
  /** Rules served in no organization this boot (none yet, unknown, or switched off): nothing ran, nothing recorded. */
  unserved: string[];
  /** Rules whose pass failed or was stopped: nothing recorded, the next boot retries. */
  failed: string[];
  grantsCreated: number;
  grantsUpdated: number;
  grantsRevoked: number;
  ms: number;
}

/**
 * Run the backfill for every declared rule whose recorded version differs from
 * its declaration. Never throws: a rule's failure is logged and leaves its
 * version unrecorded. `shouldStop` is asked between rules and between
 * organizations; a stopped pass records nothing for the rule it was in.
 */
export async function runDeclaredRuleBackfill(deps: {
  engine: DeclaredRuleBackfillEngine;
  rules: DeclaredRuleBackfillRules;
  logger?: DeclaredRuleBackfillLogger;
  shouldStop?: () => boolean;
}): Promise<DeclaredRuleBackfillReport> {
  const start = Date.now();
  const report: DeclaredRuleBackfillReport = {
    completed: [], current: [], unserved: [], failed: [], grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, ms: 0,
  };
  const { engine, rules, logger, shouldStop } = deps;
  const declared = (await rules.listDeclaredRules()) ?? [];
  if (declared.length === 0) return report;

  const names = declared.map((r) => r.name);
  // The rule column is unique, so this reads at most one row per name.
  const rows = await engine.find(DECLARED_RULE_BACKFILL_OBJECT, {
    where: { rule: { $in: names } },
    fields: ['id', 'rule', 'version'],
    limit: names.length,
    context: SYSTEM_CTX,
  });
  const recorded = new Map<string, { id: string; version: string }>();
  for (const row of (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>) {
    recorded.set(String(row.rule), { id: String(row.id), version: String(row.version) });
  }

  for (const rule of declared) {
    const version = declaredRuleVersion(rule);
    const marker = recorded.get(rule.name);
    if (marker?.version === version) {
      report.current.push(rule.name);
      continue;
    }
    if (shouldStop?.()) {
      report.failed.push(rule.name);
      continue;
    }
    try {
      const pass = await rules.reconcileDeclaredRule(rule.name, { shouldStop });
      if (!pass) {
        report.unserved.push(rule.name);
        continue;
      }
      report.grantsCreated += pass.grantsCreated;
      report.grantsUpdated += pass.grantsUpdated;
      report.grantsRevoked += pass.grantsRevoked;
      const completedAt = new Date().toISOString();
      if (marker) {
        await engine.update(DECLARED_RULE_BACKFILL_OBJECT, { id: marker.id, version, completed_at: completedAt }, { context: SYSTEM_CTX });
      } else {
        await engine.insert(DECLARED_RULE_BACKFILL_OBJECT, { rule: rule.name, version, completed_at: completedAt }, { context: SYSTEM_CTX });
      }
      report.completed.push(rule.name);
    } catch (err: any) {
      report.failed.push(rule.name);
      logger?.warn?.(
        'SharingServicePlugin: declared rule backfill did not complete for rule — its version is not recorded, ' +
          'so the next boot runs it again; records it has not reached hold no grant from it meanwhile',
        { rule: rule.name, error: err?.message },
      );
    }
  }
  report.ms = Date.now() - start;
  if (report.completed.length + report.failed.length + report.unserved.length > 0) {
    logger?.info?.('SharingServicePlugin: declared rule backfill done', {
      completed: report.completed.length,
      current: report.current.length,
      unserved: report.unserved.length,
      failed: report.failed.length,
      grantsCreated: report.grantsCreated,
      grantsUpdated: report.grantsUpdated,
      grantsRevoked: report.grantsRevoked,
      ms: report.ms,
    });
  }
  return report;
}
