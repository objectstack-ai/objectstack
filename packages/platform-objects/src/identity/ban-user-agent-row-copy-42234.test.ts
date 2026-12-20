// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42234] The Ban User confirmation an AI service account's row shows
 * describes the ban, and never the unban.
 *
 * Ban User (`ban_user`) is offered on an AI service account's row too
 * (`PLAIN_BAN_PAIR_ROW` keeps it there), while Unban User is not: that row is
 * resumed with Resume AI Service Account. Its param dialog shows the action's
 * top-level `description` as the question, one string for every row, so a
 * sentence about "the unban" told an administrator about a step that row never
 * offers. The question now says what the ban does and for how long, which is
 * true on a person's row and on an agent's alike.
 *
 * The row half is EVALUATED through the canonical engine the console delegates
 * to (`@objectstack/formula`), so the question below is the one that row shows.
 */

import { describe, expect, it } from 'vitest';
import { celEngine } from '@objectstack/formula';
import { templateSlotSource } from '@objectstack/spec/automation';
import { SysUser } from './sys-user.object.js';
import { enObjects } from '../apps/translations/en.objects.generated.js';
import { zhCNObjects } from '../apps/translations/zh-CN.objects.generated.js';
import { zhHantObjects } from '../apps/translations/zh-Hant.objects.generated.js';
import { jaJPObjects } from '../apps/translations/ja-JP.objects.generated.js';
import { koObjects } from '../apps/translations/ko.objects.generated.js';
import { deObjects } from '../apps/translations/de.objects.generated.js';
import { esESObjects } from '../apps/translations/es-ES.objects.generated.js';
import { frObjects } from '../apps/translations/fr.objects.generated.js';
import { ptBRObjects } from '../apps/translations/pt-BR.objects.generated.js';
import { ruObjects } from '../apps/translations/ru.objects.generated.js';
import { arObjects } from '../apps/translations/ar.objects.generated.js';

type Action = Record<string, unknown> & { ai?: { description?: string } };

function action(name: string): Action {
  const found = ((SysUser.actions ?? []) as Action[]).find((a) => a.name === name);
  if (!found) throw new Error(`sys_user declares no action named "${name}"`);
  return found;
}

const PLATFORM_ADMIN = { id: 'u_padmin', email: 'padmin@example.com', positions: [], isPlatformAdmin: true };
const AGENT = { id: 'usr_a', email: 'a@example.com', source: 'env_native', principal_kind: 'agent', banned: false };

function offered(name: string, record: Record<string, unknown>, features: Record<string, unknown>): boolean | string {
  const raw = action(name).visible;
  const source = typeof raw === 'string' ? raw : (raw as { source?: unknown } | undefined)?.source;
  if (typeof source !== 'string') return `NO PREDICATE on ${name}`;
  const subject = PLATFORM_ADMIN;
  const r = celEngine.evaluate(
    { dialect: 'cel', source },
    { record, extra: { current_user: subject, user: subject, ctx: { user: subject }, features } },
  );
  if (!r.ok) return `FAULT ${r.error.message.split('\n')[0].trim()}`;
  return r.value as boolean;
}

/** The question as written: the parse serves `description` as a template slot. */
function question(): string {
  return templateSlotSource(action('ban_user').description as never) as string;
}

function banQuestion(bundle: Record<string, any>): string {
  return bundle.sys_user?._actions?.ban_user?.description;
}

describe('[#42234] Ban User on an AI service account row describes the ban', () => {
  it.each([
    ['self-hosted', { organization: true, admin: true, cloudManaged: false }],
    ['cloud-managed', { organization: true, admin: false, cloudManaged: true }],
  ])('on an AI service account row (%s), Ban User is offered and Unban User is not', (_label, features) => {
    expect(offered('ban_user', AGENT, features)).toBe(true);
    expect(offered('unban_user', { ...AGENT, banned: true }, features)).toBe(false);
  });

  it('the question that row shows names no unban, and says the refusal lasts while the ban does', () => {
    const q = question();
    expect(q).not.toMatch(/unban/i);
    expect(q).toContain('while the ban lasts');
    // The warnings the #7309 pin keeps are still there.
    expect(q).toContain('signed out');
    expect(q).toContain('suspends the AI service accounts');
    expect(q).toContain('none of these comes back when the ban ends');
  });

  it('the tool description the agent reads says the same, without the unban', () => {
    const ai = action('ban_user').ai?.description ?? '';
    expect(ai).not.toMatch(/unban/i);
    expect(ai).toContain('while the ban lasts');
  });

  it('the English bundle carries the source question, and zh-CN says it in the ban\'s own terms', () => {
    expect(banQuestion(enObjects)).toBe(question());
    const zh = banQuestion(zhCNObjects);
    expect(zh).toContain('封禁期间');
    expect(zh).not.toContain('解除封禁');
  });

  it.each([
    ['zh-Hant', zhHantObjects, '解除停權'],
    ['ja-JP', jaJPObjects, '解除'],
    ['ko', koObjects, '해제'],
    ['de', deObjects, 'Entsperr'],
    ['es-ES', esESObjects, 'desbloqueo'],
    ['fr', frObjects, 'levée du bannissement'],
    ['pt-BR', ptBRObjects, 'desbanimento'],
    ['ru', ruObjects, 'разблокир'],
    ['ar', arObjects, 'إلغاء الحظر'],
  ])('%s: the question is translated and no longer names the unban', (_locale, bundle, unbanWord) => {
    const q = banQuestion(bundle);
    expect(q).toBeTruthy();
    expect(q).not.toBe(question());
    expect(q).not.toContain(unbanWord);
  });
});
