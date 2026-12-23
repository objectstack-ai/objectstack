import { describe, it, expect } from 'vitest';
import {
  SharingConfigSchema,
  type SharingConfig,
} from './sharing.zod';

// ---------------------------------------------------------------------------
// SharingConfigSchema
// ---------------------------------------------------------------------------
describe('SharingConfigSchema', () => {
  it('should accept empty config with defaults', () => {
    const config: SharingConfig = SharingConfigSchema.parse({});
    expect(config.enabled).toBe(false);
    expect(config.allowAnonymous).toBe(false);
    expect(config.publicLink).toBeUndefined();
    expect(config.expiresAt).toBeUndefined();
  });

  it('should accept full sharing config', () => {
    const config = SharingConfigSchema.parse({
      enabled: true,
      publicLink: 'https://app.example.com/share/abc123',
      expiresAt: '2027-01-01T00:00:00Z',
      allowAnonymous: true,
    });

    expect(config.enabled).toBe(true);
    expect(config.publicLink).toBe('https://app.example.com/share/abc123');
    expect(config.expiresAt).toBe('2027-01-01T00:00:00Z');
    expect(config.allowAnonymous).toBe(true);
  });

  it('should accept config with only enabled', () => {
    const config = SharingConfigSchema.parse({ enabled: true });
    expect(config.enabled).toBe(true);
  });
});

// ADR-0049 enforce-or-remove: a form's sharing block declares no password and
// no email-domain list. Each retired key is refused with its prescription
// (the `s` flag because the message spans lines), its never-accepted alias
// spellings answer with the retirement rather than a rename onto a refused
// key, and the parsed output never carries either key.
describe('SharingConfigSchema — the retired password and domain keys', () => {
  const messageOf = (input: unknown): string => {
    const result = SharingConfigSchema.safeParse(input);
    expect(result.success).toBe(false);
    return result.success ? '' : result.error.issues.map((i) => i.message).join('\n');
  };

  it('refuses `password` with its prescription, whatever the value', () => {
    for (const value of ['secret123', '', null, 42]) {
      expect(messageOf({ enabled: true, password: value })).toMatch(
        /`sharing\.password` was removed.*Delete the key.*share link.*os migrate meta --from 19\.0`/s,
      );
    }
  });

  it('refuses `allowedDomains` with its prescription, an empty list included', () => {
    for (const value of [['acme.com'], []]) {
      expect(messageOf({ enabled: true, allowedDomains: value })).toMatch(
        /`sharing\.allowedDomains` was removed.*Delete the key.*os migrate meta --from 19\.0`/s,
      );
    }
  });

  it('answers each former alias of `allowedDomains` with the retirement, never a rename', () => {
    for (const alias of ['domains', 'allowedDomain', 'emailDomains']) {
      const message = messageOf({ enabled: true, [alias]: ['acme.com'] });
      expect(message).toMatch(/`sharing\.allowedDomains`.*was removed.*Delete the key/s);
      expect(message).not.toContain(`\`${alias}\` → \`allowedDomains\``);
    }
  });

  it('CONTROL: a sharing block without either key parses, and its output carries neither', () => {
    const config = SharingConfigSchema.parse({
      enabled: true,
      allowAnonymous: true,
      publicLink: 'contact-us',
      expiresAt: '2027-01-01T00:00:00Z',
    });
    expect(config).not.toHaveProperty('password');
    expect(config).not.toHaveProperty('allowedDomains');
    expect(config.expiresAt).toBe('2027-01-01T00:00:00Z');
  });
});

// `EmbedConfigSchema` had a describe block here until #5015 removed the schema
// (ADR-0049 enforce-or-remove — no carrier key anywhere, unreachable from every
// metadata root, zero parse outside this file; its would-be carrier `App.embed`
// was itself retired in 17.0.0). Its absence is pinned by symbol identity in
// `notification-embed-retirement.test.ts`, not by the silence here.
//
// `SharingConfigSchema` above is deliberately untouched — it is a LIVE door
// (`FormViewSchema.sharing`, read by `rest-server.ts`). One file, two verdicts.
