// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Re-evaluate the sharing rules that name a day when an organization's time
 * zone changes.
 *
 * A bare day in a rule's criteria is the day of the record's organization
 * (ADR-0053 D-D1 items 11-18), so the records such a rule matches move with
 * the organization's `localization.timezone` although no record is written. The
 * record hooks therefore hear nothing, and a boot re-reads stored rules but not
 * a declared one whose version is recorded (`declared-rule-backfill.ts`).
 *
 * ## Two seams, because neither is enough alone
 *
 *  - The WRITE of the setting's row names the organization, but it is heard
 *    before the zone cached for that organization is retired
 *    (`resolveLocalizationContext`). A pass started there reads the old zone.
 *  - The settings service's CHANGE EVENT comes after the cached zone is
 *    retired, but it names no organization, and every replica of a cluster
 *    hears it.
 *
 * So the write hook notes whose zone moved, and the event starts the pass over
 * what was noted. A replica that did not take the write has noted nothing and
 * does nothing.
 *
 * ## What is re-evaluated
 *
 * Only active rules whose criteria name a day (`criteriaReadsADay`), in the
 * organization whose zone moved. The deployment's own default moves every
 * organization that sets none of its own; that pass covers every organization,
 * and changes nothing in one whose zone stayed.
 *
 * ## In the background, withdrawals first
 *
 * A pass reads the records each rule shares, so its cost grows with the data
 * and the save does not wait for it. It runs on the shared
 * {@link ruleRegrantQueue}: first what declared rules no longer warrant is
 * withdrawn, then each stored rule is settled both ways, then declared rules
 * grant what they now owe.
 *
 * ## A pass that is cut short
 *
 * The write hook removes the recorded version of every declared rule the change
 * can move, and the version is written back only when that rule's pass
 * completed. Otherwise the next boot runs it, as it runs any rule without one;
 * stored rules are re-evaluated by every boot.
 * A declared rule the boot's backfill is still granting has no version to remove
 * yet, and that backfill read the old zone. So the pass starts after it, and
 * first removes what it recorded; the queue is not held meanwhile.
 * A row written around the settings service, which announces nothing, is
 * covered the same way: no pass starts for it here, and the next boot runs it.
 */

import { storedHookRow } from '@objectstack/core';
import {
  recordDeclaredRuleVersion,
  withdrawDeclaredRuleVersions,
  type DeclaredRuleBackfillEngine,
} from './declared-rule-backfill.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { criteriaReadsADay } from './rule-criteria.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { RulePassUnconfirmedError } from './rule-pass-second-reading.js';
import { isDeclaredSharingRule, type SharingRuleService } from './sharing-rule-service.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** Package id of these hooks: a rule rebind must not remove them. */
export const ZONE_CHANGE_RECOMPUTE_PACKAGE = 'plugin-sharing:zone-change-recompute';

/** The setting an organization's day is read by. */
const ZONE_NAMESPACE = 'localization';
const ZONE_KEY = 'timezone';

/** The objects its values are stored in: an organization's own, and the deployment's default. */
const ORGANIZATION_SETTING_OBJECT = 'sys_setting';
const DEPLOYMENT_SETTING_OBJECT = 'sys_platform_setting';

/** The change event's half of the settings service. */
export interface ZoneChangeSettings {
  subscribe?(namespace: string | undefined, handler: () => void): () => void;
}

export interface ZoneChangeEngine extends DeclaredRuleBackfillEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => any | Promise<any>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
}

export type ZoneChangeRules = Pick<
  SharingRuleService,
  'listEveryRule' | 'listDeclaredRules' | 'evaluateRule' | 'reconcileDeclaredRule'
>;

export interface ZoneChangeRecomputeDeps {
  engine: ZoneChangeEngine;
  rules: ZoneChangeRules;
  /** The settings service, asked for at each change: it may register after this plugin starts. */
  settings: () => ZoneChangeSettings | undefined;
  /** Settles when the declared-rule backfill of this boot has ended; never rejects. */
  backfillEnded: () => Promise<unknown>;
  logger?: OptionalSharingLogger;
  /** Asked between rules and pages: a stopped pass leaves its versions unrecorded. */
  shouldStop?: () => boolean;
}

/** Whose zone moved: some organizations, or (`everywhere`) any of them. */
class ZoneScope {
  everywhere = false;
  readonly organizations = new Set<string>();

  get empty(): boolean {
    return !this.everywhere && this.organizations.size === 0;
  }

  add(organization: string | null): void {
    if (organization === null) this.everywhere = true;
    else this.organizations.add(organization);
  }

  /** Move everything `other` holds into this one. */
  take(other: ZoneScope): void {
    this.everywhere ||= other.everywhere;
    for (const organization of other.organizations) this.organizations.add(organization);
    other.everywhere = false;
    other.organizations.clear();
  }

  covers(organization: string | null | undefined): boolean {
    return this.everywhere || (typeof organization === 'string' && this.organizations.has(organization));
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export class ZoneChangeRecompute {
  /** Written, its change event not heard yet: the cached zone may still be the old one. */
  private readonly noted = new ZoneScope();
  /** Announced, waiting for the queued pass. */
  private readonly due = new ZoneScope();
  private queued = false;
  private running: Promise<void> = Promise.resolve();
  /** The versions this module removed, each written back once its rule's pass completed. */
  private readonly withdrawn = new Map<string, string>();
  private heardOn: ZoneChangeSettings | undefined;
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly deps: ZoneChangeRecomputeDeps) {}

  /** Bind the write hook. An organization's deletion, the one delete of these rows, leaves no grants to move. */
  bind(): void {
    const { engine } = this.deps;
    engine.unregisterHooksByPackage(ZONE_CHANGE_RECOMPUTE_PACKAGE);
    for (const event of ['afterInsert', 'afterUpdate']) {
      for (const object of [ORGANIZATION_SETTING_OBJECT, DEPLOYMENT_SETTING_OBJECT]) {
        engine.registerHook(event, (hookCtx) => this.onSettingWrite(object, hookCtx), {
          object,
          packageId: ZONE_CHANGE_RECOMPUTE_PACKAGE,
          // Beside the other recomputes.
          priority: 190,
        });
      }
    }
  }

  /** Stop listening, and wait for a pass that is already running. */
  async stop(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.heardOn = undefined;
    await this.running;
  }

  /**
   * Never throws: a setting that was saved is saved. Judged by the row as
   * stored, before and after the write, whatever an app's hook answers.
   */
  private async onSettingWrite(object: string, hookCtx: any): Promise<void> {
    const stored = storedHookRow(hookCtx);
    const previous = isRecord(stored.previous) ? stored.previous : {};
    const written = { ...previous, ...(isRecord(hookCtx?.input?.data) ? hookCtx.input.data : {}) };
    const row = { ...written, ...(isRecord(stored.result) ? stored.result : {}) };
    if (row.namespace !== ZONE_NAMESPACE || row.key !== ZONE_KEY) return;
    const before = previous.value ?? null;
    if ((row.value ?? null) === before && (written.value ?? null) === before) return;

    const organization = object === ORGANIZATION_SETTING_OBJECT ? row.organization_id : null;
    this.listen();
    // Noted before anything is awaited, so a pass that is finishing now writes no version back over this change.
    this.noted.add(typeof organization === 'string' && organization !== '' ? organization : null);
    await this.withdrawVersions();
  }

  /** Remove the versions the noted change leaves behind. Never throws. */
  private async withdrawVersions(): Promise<void> {
    try {
      const declared = (await this.declaredRulesNamingADay()).map((rule) => rule.name);
      for (const [name, version] of await withdrawDeclaredRuleVersions(this.deps.engine, new Set(declared))) {
        this.withdrawn.set(name, version);
      }
    } catch (err: any) {
      this.deps.logger?.warn?.(
        '[sharing-rule] time zone changed: the recorded versions of the declared rules that name a day could not be ' +
          'removed — if the server stops before the pass that follows completes, evaluate those rules by hand',
        { error: err?.message },
      );
    }
  }

  /**
   * Subscribe to the settings service in place now. Done at the first write,
   * whose own event is still to come, so nothing is concluded at start from a
   * service that had not registered yet.
   */
  private listen(): void {
    const settings = this.deps.settings();
    if (!settings || settings === this.heardOn || typeof settings.subscribe !== 'function') return;
    this.unsubscribe?.();
    this.unsubscribe = settings.subscribe(ZONE_NAMESPACE, () => this.onChangeAnnounced());
    this.heardOn = settings;
  }

  /** Synchronous, as the settings bus asks of its handlers. */
  private onChangeAnnounced(): void {
    if (this.noted.empty) return;
    this.due.take(this.noted);
    if (this.queued) return;
    this.queued = true;
    const start = () => ruleRegrantQueue.enqueue(() => {
      this.queued = false;
      const scope = new ZoneScope();
      scope.take(this.due);
      this.running = this.run(scope);
      return this.running;
    });
    void Promise.resolve(this.deps.backfillEnded()).then(start, start);
  }

  private async declaredRulesNamingADay() {
    const declared = (await this.deps.rules.listDeclaredRules()) ?? [];
    return declared.filter((rule) => rule.active && criteriaReadsADay(rule.criteria));
  }

  /** One pass over `scope`. Never throws: a rule's failure is logged, and the rest still run. */
  private async run(scope: ZoneScope): Promise<void> {
    const { rules, engine, logger, shouldStop } = this.deps;
    if (shouldStop?.()) return;
    await this.withdrawVersions();
    const failed = new Set<string>();
    const attempt = async (rule: string, work: () => Promise<boolean>): Promise<void> => {
      if (shouldStop?.()) {
        failed.add(rule);
        return;
      }
      try {
        if (!(await work())) failed.add(rule);
      } catch (err: any) {
        failed.add(rule);
        if (err instanceof RulePassUnconfirmedError) return; // already reported, naming the rule and the remedy
        logger?.warn?.(
          '[sharing-rule] time zone changed: a rule that names a day could not be re-evaluated — its grants may still ' +
            'follow the old time zone until the next restart, or until the rule is evaluated',
          { rule, error: err?.message },
        );
      }
    };

    let declared: string[] = [];
    let stored: Array<{ id: string; name: string }> = [];
    try {
      declared = (await this.declaredRulesNamingADay()).map((rule) => rule.name);
      stored = (await rules.listEveryRule({ activeOnly: true }, SYSTEM_CTX as any))
        .filter((rule) => !isDeclaredSharingRule(rule) && scope.covers(rule.organization_id) && criteriaReadsADay(rule.criteria))
        .map((rule) => ({ id: String(rule.id), name: rule.name }));
    } catch (err: any) {
      this.withdrawn.clear();
      logger?.warn?.(
        '[sharing-rule] time zone changed: the sharing rules could not be read — the grants of rules that name a day ' +
          'follow the old time zone until the next restart',
        { error: err?.message },
      );
      return;
    }

    const targets = scope.everywhere ? [undefined] : [...scope.organizations];
    const reconcileDeclared = async (half: 'revoke' | 'grant'): Promise<void> => {
      for (const name of declared) {
        for (const organization of targets) {
          await attempt(name, async () => {
            const pass = await rules.reconcileDeclaredRule(name, { half, organization, shouldStop });
            // Not served there, or a record changed under the pass (it was
            // settled): no version is written back, as in the backfill, so the
            // next boot looks again.
            return pass !== null && pass.changedDuringPass === 0;
          });
        }
      }
    };
    await reconcileDeclared('revoke');
    for (const rule of stored) {
      await attempt(rule.name, async () => {
        await rules.evaluateRule(rule.id, SYSTEM_CTX as any);
        return true;
      });
    }
    await reconcileDeclared('grant');

    // A rule that failed here keeps no version whatever a later pass over
    // another organization completes.
    for (const name of failed) this.withdrawn.delete(name);
    logger?.info?.('[sharing-rule] time zone changed — re-evaluated the rules that name a day', {
      organizations: scope.everywhere ? 'all' : scope.organizations.size,
      declared: declared.length, stored: stored.length, failed: failed.size,
    });
    for (const [name, version] of [...this.withdrawn]) {
      // Another change is owed its pass: the versions wait for it.
      if (!this.noted.empty || !this.due.empty) return;
      this.withdrawn.delete(name);
      try {
        await recordDeclaredRuleVersion(engine, name, version);
      } catch (err: any) {
        logger?.warn?.(
          '[sharing-rule] time zone changed: a declared rule was re-evaluated but its version could not be recorded — ' +
            'the next restart evaluates it once more',
          { rule: name, error: err?.message },
        );
      }
    }
  }
}
