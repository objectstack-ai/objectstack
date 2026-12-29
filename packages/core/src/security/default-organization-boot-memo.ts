// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One boot asks "which organization is it?" many times: the security
 * bootstrap, the suggestion reconcile and every settings namespace read each
 * ask, and each ask is one or two database round trips. This is the boot read
 * memo (`boot-read-memo.ts`, which holds what keeps it from answering wrongly)
 * of that question.
 *
 * Only an answer that NAMES an organization is kept. "None yet" is read again,
 * because the boot may create it a moment later.
 */
import { SystemObjectName } from '@objectstack/spec/system';
import { armBootReadMemo, readOncePerBoot } from '../boot-read-memo.js';
import type { PluginContext } from '../types.js';

const MEMO = 'com.objectstack.core.default-organization-boot-memo';

/** Turn the memo on for this kernel's boot (`armBootReadMemo`). Each reader's plugin asks. */
export function armDefaultOrganizationBootMemo(ctx: PluginContext, engine: unknown): void {
  armBootReadMemo(ctx, engine, { name: MEMO, objects: [SystemObjectName.ORGANIZATION] });
}

/** Answer `read()`, or what the same `key` was answered earlier in this boot. `names` says whether an answer may be kept. */
export async function readDefaultOrganizationOncePerBoot<T>(
  engine: unknown,
  key: string,
  read: () => Promise<T>,
  names: (answer: T) => boolean,
): Promise<T> {
  return readOncePerBoot(engine, MEMO, key, read, names);
}
