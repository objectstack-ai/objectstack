// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The filter every text of a live round over an app card passes before it is
 * printed, recorded or graded: each key the round issued, and the
 * administrator's password, replaced by `[key of PERSON]`.
 *
 * A secret is found as it stands, and in the forms a client writes it in:
 *
 *   in JSON, and in JSON inside a JSON string    `\"` and `\\` and `\/` escaped
 *   in a URL                                     percent-encoded, whole or in part
 *   in a header line                             as it stands after `Bearer `, and in
 *                                                the base64 of `Basic` (`name:secret`)
 *
 * and cut short at either end of a text, because logs keep their last
 * characters and messages their first. Any other text in the shape of a
 * platform key (`osk_…`) is replaced too: a setup that failed may have printed
 * one that it never handed over.
 */

/** A piece of a secret this long gives it away; `osk_` and a few letters do not. */
const MIN_PIECE = 8;

/** An API key of the platform, whoever it belongs to. */
const ANY_KEY = /osk_[A-Za-z0-9_-]{16,}/g;

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One character of a secret, as any of the encodings writes it. */
function charForms(c: string): string {
  const percent = [...Buffer.from(c, 'utf8')].map((b) => `%${b.toString(16).padStart(2, '0').replace(/[a-f]/g, (x) => `[${x}${x.toUpperCase()}]`)}`).join('');
  const unicode = [...Array(c.length).keys()].map((i) => `\\\\+u${c.charCodeAt(i).toString(16).padStart(4, '0').replace(/[a-f]/g, (x) => `[${x}${x.toUpperCase()}]`)}`).join('');
  return `(?:${/["\\/]/.test(c) ? '\\\\*' : ''}${escapeRegExp(c)}|${percent}|${unicode}${c === ' ' ? '|\\+' : ''})`;
}

/** The base64 of any text that holds `secret`, less the characters its neighbours share: one form for each place it may start at. */
function base64Forms(secret: string): string[] {
  const bytes = Buffer.from(secret, 'utf8');
  return [0, 1, 2].flatMap((shift) => {
    const all = Buffer.concat([Buffer.alloc(shift), bytes]).toString('base64').replace(/=+$/, '');
    const from = Math.ceil((shift * 8) / 6);
    const to = Math.floor(((shift + bytes.length) * 8) / 6);
    const core = all.slice(from, to);
    return core.length < MIN_PIECE ? [] : [core, core.replace(/\+/g, '-').replace(/\//g, '_')];
  });
}

export class SecretFilter {
  private readonly secrets: Array<{ secret: string; as: string; whole: RegExp }> = [];

  /** From here on `secret` is replaced by `[key of who]` wherever it stands. */
  add(secret: string, who: string): void {
    const whole = new RegExp([[...secret].map(charForms).join(''), ...base64Forms(secret).map(escapeRegExp)].join('|'), 'g');
    this.secrets.push({ secret, as: `[key of ${who}]`, whole });
    this.secrets.sort((a, b) => b.secret.length - a.secret.length); // one secret inside another
  }

  text(s: string): string {
    let out = s;
    for (const { as, whole } of this.secrets) out = out.replace(whole, () => as);
    for (const { secret, as } of this.secrets) {
      for (let n = secret.length - 1; n >= MIN_PIECE; n--) {
        if (out.startsWith(secret.slice(-n))) out = as + out.slice(n);
        if (out.endsWith(secret.slice(0, n))) out = out.slice(0, -n) + as;
      }
    }
    return out.replace(ANY_KEY, '[key]');
  }

  /** `value` with every string in it filtered, the names of its members too. */
  deep<T>(value: T): T {
    if (typeof value === 'string') return this.text(value) as T;
    if (Array.isArray(value)) return value.map((v) => this.deep(v)) as T;
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [this.text(k), this.deep(v)])) as T;
  }

  /** `e` as an error that holds no secret: its name, its filtered message, and no stack or cause. */
  error(e: unknown): Error {
    const clean = new Error(this.text(e instanceof Error ? e.message : String(e)));
    clean.name = e instanceof Error ? e.name : 'Error';
    delete clean.stack;
    return clean;
  }
}
