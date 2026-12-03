// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud ADR-0118 D5] Studio → AI → Skills shows each app's ask skill text
 * against the cap (`8,520 / 8,000`), red when over — counted with the spec's
 * measure, the one `os validate` and the save door refuse with.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { packageSkillTextLength } from '@objectstack/spec/ai';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { SkillTextCapTotals, appSkillTextTotals } from './SkillTextCapTotals.js';

// The zh studio namespace loads lazily in the app; load it once, at collection.
await loadStudioCatalogue('zh');

afterEach(cleanup);

/** A skill row of `size` characters, as the list serves it. */
function row(name: string, size: number, packageId?: string, surface?: 'ask' | 'build' | 'both') {
  const base = { name, label: 'Skill', tools: [] as string[], ...(surface ? { surface } : {}) };
  return {
    ...base,
    instructions: 'x'.repeat(size - packageSkillTextLength({ ...base, surface: 'ask' }) - 1),
    ...(packageId ? { _packageId: packageId } : {}),
  };
}

const ROWS = [
  row('a', 5000, 'com.acme.crm'),
  row('b', 3520, 'com.acme.crm', 'both'),
  row('c', 4000, 'com.acme.help'),
  row('d', 9000, 'com.acme.help', 'build'),
  row('loose', 9000),
];

describe('SkillTextCapTotals', () => {
  it('sums each app with the spec measure; a build skill and a package-less skill count nothing', () => {
    expect(appSkillTextTotals(ROWS)).toEqual([
      { packageId: 'com.acme.crm', total: 8520 },
      { packageId: 'com.acme.help', total: 4000 },
    ]);
  });

  it('an inactive skill counts nothing (the spec measure)', () => {
    expect(appSkillTextTotals([row('a', 5000, 'com.acme.crm'), { ...row('b', 5000, 'com.acme.crm'), active: false }]))
      .toEqual([{ packageId: 'com.acme.crm', total: 5000 }]);
  });

  it('shows "total / cap" per app, red (marked over) only when over', () => {
    render(<SkillTextCapTotals items={ROWS} locale="en" />);
    const [crm, help] = screen.getAllByTestId('skill-text-cap-total');
    expect(crm).toHaveTextContent('com.acme.crm — ask skill text 8,520 / 8,000');
    expect(crm).toHaveAttribute('data-over', 'true');
    expect(crm).toHaveClass('text-destructive');
    expect(help).toHaveTextContent('com.acme.help — ask skill text 4,000 / 8,000');
    expect(help).toHaveAttribute('data-over', 'false');
    expect(help).not.toHaveClass('text-destructive');
  });

  it('speaks Chinese in the Chinese locale', () => {
    render(<SkillTextCapTotals items={ROWS.slice(0, 2)} locale="zh-CN" />);
    expect(screen.getByTestId('skill-text-cap-total')).toHaveTextContent('com.acme.crm — 问数技能合计 8,520 / 8,000 字');
  });

  it('draws nothing when no listed skill belongs to an app', () => {
    render(<SkillTextCapTotals items={[row('loose', 100)]} locale="en" />);
    expect(screen.queryByTestId('skill-text-cap-totals')).toBeNull();
  });
});
