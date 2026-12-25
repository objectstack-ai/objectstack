// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — a script action that crashed on the server showed the
 * server's fixed English phrase, `Internal server error`, in every language.
 * The console's dispatch now answers its own sentence in the session's
 * language, read from the packs `@object-ui/i18n` ships.
 */

import { describe, expect, it, vi } from 'vitest';
import type { ActionDef, ServerActionFetch } from '@object-ui/core';
import { builtInLocales } from '@object-ui/i18n/locales';
import { createConsoleServerActionHandler } from '../consoleServerAction';

const ACTION = { type: 'script', name: 'discount', objectName: 'deal', recordId: 'd1' } as ActionDef;
type Pack = { actions: Record<string, string> };

function run(error: Record<string, unknown>, lang?: string) {
  const fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ success: false, error }) }));
  const pack = lang ? (builtInLocales as unknown as Record<string, Pack>)[lang] : undefined;
  return createConsoleServerActionHandler({
    fetch: fetch as unknown as ServerActionFetch,
    baseUrl: () => '',
    resolveObject: () => 'deal',
    onRefresh: () => {},
    t: pack ? (key, english) => (key.startsWith('actions.') ? pack.actions[key.slice('actions.'.length)] : undefined) ?? english : undefined,
  })(ACTION);
}

const CRASH = { code: 'INTERNAL_ERROR', message: 'Internal server error' };

describe('a crashed script action says so in the session’s language (objectstack#42846)', () => {
  it('reads the Chinese sentence in a Chinese session', async () => {
    expect(await run(CRASH, 'zh-Hans')).toEqual({
      success: false,
      error: '服务器出错，操作没有完成。请重试；如果仍然失败，请联系管理员。',
    });
  });

  it('every pack has a sentence of its own', async () => {
    const said = await Promise.all(Object.keys(builtInLocales).map(async (lang) => (await run(CRASH, lang)).error));
    expect(said.every((text) => text && text !== CRASH.message)).toBe(true);
    expect(new Set(said).size).toBe(said.length);
  });

  it('reads the English sentence with no translator', async () => {
    expect((await run(CRASH)).error).toMatch(/^The action did not finish because of an error on the server\./);
  });

  it('CONTROL: a sentence the server wrote is kept', async () => {
    const message = "Action 'discount' ran out of time.";
    expect((await run({ code: 'INTERNAL_ERROR', message }, 'zh-Hans')).error).toBe(message);
  });
});
