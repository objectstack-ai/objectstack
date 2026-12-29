// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The datasource-level `ssl` block (or the `config.ssl` shorthand) resolved to
 * the one value every SQL driver arm of the factory starts from. A leaf module
 * that imports no driver package, so a test can pin it without loading one
 * (`check:test-source-alias`); moved out of `default-datasource-driver-factory.ts`
 * (#31327).
 */

import type { DatasourceConnectionSpec } from './contracts/index.js';

/** The certificate keys, with the PEM block each one is pasted as. */
const PEM_TEXT_KEYS = { ca: 'CERTIFICATE', cert: 'CERTIFICATE', key: 'PRIVATE KEY' } as const;

/**
 * Whether `text` is read as PEM: its first BEGIN line is closed by the END line
 * of the same label before another marker. Text around the block is allowed, and
 * a leading byte order mark, as OpenSSL reads both. One pass over the lines: the
 * text can come from a request, and one expression over the whole of it takes
 * quadratic time on BEGIN lines that nothing closes.
 */
function holdsPemBlock(text: string): boolean {
  let end: string | undefined;
  for (const line of text.replace(/^\uFEFF/, '').split('\n')) {
    if (!line.startsWith('-----')) continue;
    if (end !== undefined) return line.trimEnd() === end;
    const label = /^-----BEGIN ([A-Z0-9 ]+)-----\s*$/.exec(line)?.[1];
    if (label !== undefined) end = `-----END ${label}-----`;
  }
  return false;
}

/**
 * Refuse a `ca`, `cert` or `key` that is not PEM text, a file path above all.
 * No code reads a file these keys name, and the clients do not say so: Node drops
 * a `ca` it cannot read in silence, so with `rejectUnauthorized: false` the
 * connection opens on an authority nobody loaded, and a `cert` or `key` fails
 * as an OpenSSL parser error that names no setting.
 *
 * The message names keys only. ⛔ Never a value: `key` is a private key.
 */
function assertPemText(spec: DatasourceConnectionSpec, slot: 'ssl' | 'config.ssl', values: object): void {
  const refused = (Object.keys(PEM_TEXT_KEYS) as (keyof typeof PEM_TEXT_KEYS)[]).filter((name) => {
    const value = (values as Record<string, unknown>)[name];
    return typeof value === 'string' && value !== '' && !holdsPemBlock(value);
  });
  if (refused.length === 0) return;
  const labels = [...new Set(refused.map((name) => PEM_TEXT_KEYS[name]))];
  throw new Error(
    `${spec.name ? `datasource '${spec.name}'` : 'this datasource'}: ${refused.map((name) => `\`${slot}.${name}\``).join(', ')} `
      + `${refused.length === 1 ? 'is' : 'are'} not PEM text. Paste the content of the file, from its `
      + `${labels.map((label) => `\`-----BEGIN ${label}-----\``).join(' or ')} line to its END line, with the line `
      + 'breaks kept. A file path does not work: the file is not read.',
  );
}

/**
 * The `ssl` value to hand a SQL client, from the datasource's TLS block or the
 * per-driver on/off shorthand.
 *
 * `datasource.ssl` is declared, strict, documented — and until #4410 stopped at
 * the record: nothing put it on the connection spec, so a TLS block with a CA
 * certificate in it configured precisely nothing, which is the failure its own
 * schema comment warns about ("a TLS setting that never took effect looked
 * identical to one that did"). The block wins when present because it is the
 * more specific statement; `config.ssl` remains the boolean shorthand. A row
 * stored before the shorthand was a boolean can hold an object there, which is
 * handed on as it stands. In either slot a certificate that is not PEM text is
 * refused ({@link assertPemText}); with TLS off the block is not read at all.
 *
 * ⚠️ The `true` this can return is a `pg` spelling, not a universal one — see
 * `mysqlSslOption` in the driver factory, which re-expands it for `mysql2`. Do not "simplify"
 * that call away.
 */
export function resolveSslOption(spec: DatasourceConnectionSpec): unknown {
  const block = spec.ssl as
    | { enabled?: boolean; rejectUnauthorized?: boolean; ca?: string; cert?: string; key?: string }
    | undefined;
  if (block) {
    if (block.enabled === false) return false;
    assertPemText(spec, 'ssl', block);
    const options = {
      ...(block.rejectUnauthorized !== undefined ? { rejectUnauthorized: block.rejectUnauthorized } : {}),
      ...(block.ca ? { ca: block.ca } : {}),
      ...(block.cert ? { cert: block.cert } : {}),
      ...(block.key ? { key: block.key } : {}),
    };
    // `ssl: {}` would read as "TLS with default options" to `pg`, which is what
    // `enabled: true` with nothing else means anyway — but an empty object is
    // an odd thing to hand a client, so collapse it to the boolean.
    return Object.keys(options).length > 0 ? options : true;
  }
  const shorthand = (spec.config ?? {}).ssl;
  if (shorthand == null) return undefined;
  if (typeof shorthand === 'object') assertPemText(spec, 'config.ssl', shorthand);
  return shorthand;
}
