// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #40960 (ruling B, record 7636978050) — the webhook "Send Test" is the live
// case of a failure outcome shown in a green success toast. Its declared
// tones: `not_delivered` an error, `sending` neutral (info), `delivered` left
// out so it stays success. Read off the PARSED object, so the declaration is
// one the spec accepts (a tone naming no `outcomeMessages` entry is refused).

import { describe, it, expect } from 'vitest';
import { SysWebhook } from './sys-webhook.object.js';

describe('#40960 — sys_webhook.send_test toast tones', () => {
  it('declares not_delivered as error and sending as info, each beside its sentence', () => {
    const sendTest = (SysWebhook.actions as Array<{ name: string; outcomeMessages?: object; outcomeSeverity?: object }>)
      .find((a) => a.name === 'send_test');
    expect(sendTest?.outcomeSeverity).toEqual({ not_delivered: 'error', sending: 'info' });
    for (const outcome of Object.keys(sendTest!.outcomeSeverity!)) expect(sendTest!.outcomeMessages).toHaveProperty(outcome);
  });
});
