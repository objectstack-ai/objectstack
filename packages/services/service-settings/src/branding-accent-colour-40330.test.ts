// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40330 — Setup › Branding's colour is named for what it colours and sits
 * after the logo. It read 「主题色」 / "Accent colour", which an owner took for
 * "the system's colour"; a save that changed nothing in the console then looked
 * broken. The key keeps its name, so stored rows and the runtime config's
 * `brandColor` reader are untouched.
 */
import { describe, it, expect } from 'vitest';
import { brandingSettingsManifest } from './manifests/branding.manifest.js';
import { zhCN, zhHant } from './translations/index.js';

const keys = () => brandingSettingsManifest.specifiers.filter((s) => 'key' in s).map((s) => (s as { key: string }).key);
const colour = () => brandingSettingsManifest.specifiers.find((s) => (s as { key?: string }).key === 'accent_color') as { label: string; description: string; type: string };

describe('the branding colour setting (#40330)', () => {
  it('keeps its key and type, and comes after the logo', () => {
    expect(colour().type).toBe('color');
    expect(keys().indexOf('accent_color')).toBe(keys().indexOf('logo_url') + 1);
  });

  it('is named for the browser and the sign-in pages, not as an accent', () => {
    expect(colour().label).toBe('Browser and sign-in colour');
    expect(colour().label).not.toMatch(/accent/i);
    expect(colour().description).toMatch(/browser/i);
    expect(colour().description).toMatch(/sign-in/i);
  });

  it('the Chinese labels no longer read 主题色 / 主題色', () => {
    expect(JSON.stringify(zhCN)).toContain('"label":"浏览器与登录页颜色"');
    expect(JSON.stringify(zhCN)).not.toContain('"label":"主题色"');
    expect(JSON.stringify(zhHant)).not.toContain('"label":"主題色"');
  });
});
