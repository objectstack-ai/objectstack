// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Duplicate dialog after the server answered (objectstack#43598): every
 * answer leads to the copy, a form that lost its public link is named by its
 * title in the reader's language, and what was not copied keeps its reason.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DuplicatePackageResponse } from '@objectstack/spec/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { DuplicatePackageOutcome } from './DuplicatePackageOutcome';

await loadStudioCatalogue('zh');
afterEach(cleanup);

const WHOLE: DuplicatePackageResponse = {
  success: true,
  copiedCount: 3,
  failedCount: 0,
  targetPackageId: 'com.acme.desk-copy',
  copied: [],
  failed: [],
};
const note = (name: string, label?: string | Record<string, string>) => ({
  type: 'form', name, ...(label ? { label } : {}), code: 'form_public_link_removed' as const, publicLink: '/forms/x',
});

function draw(answer: DuplicatePackageResponse, locale = 'zh-CN') {
  const onOpen = vi.fn();
  render(<DuplicatePackageOutcome answer={answer} name="服务台 副本" onOpen={onOpen} onClose={() => {}} locale={locale} />);
  fireEvent.click(screen.getByTestId('studio-package-menu-duplicate-open'));
  expect(onOpen, 'every answer leads to the copy').toHaveBeenCalledTimes(1);
  return screen.getByTestId('studio-package-menu-duplicate-headline').textContent;
}

describe('DuplicatePackageOutcome', () => {
  it('a whole duplicate names the copy and has nothing more to say', () => {
    expect(draw(WHOLE)).toContain('服务台 副本');
    expect(screen.queryByTestId('studio-package-menu-duplicate-links')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu-duplicate-failed')).toBeNull();
  });

  it('names each form that lost its link by its title in the reader\'s language, else by its name', () => {
    draw({ ...WHOLE, notes: [note('desk_t.contact', '联系我们'), note('desk_t.survey', { en: 'Survey', 'zh-CN': '意见反馈' }), note('desk_t.plain')] });
    expect(screen.getByTestId('studio-package-menu-duplicate-links')).toHaveTextContent('联系我们、意见反馈、desk_t.plain');
    expect(screen.queryByTestId('studio-package-menu-duplicate-failed')).toBeNull();
  });

  it('a partial duplicate lists every item that was not copied with its reason, beside the forms that lost their link', () => {
    const failed = Array.from({ length: 7 }, (_, i) => ({ type: 'flow', name: `flow_${i}`, error: `reason ${i}` }));
    const headline = draw({ ...WHOLE, success: false, failedCount: 7, failed, notes: [note('desk_t.contact', '联系我们')] });
    expect(headline).toContain('7');
    for (const f of failed) expect(screen.getByTestId('studio-package-menu-duplicate-failed')).toHaveTextContent(`flow/${f.name}${f.error}`);
    expect(screen.getByTestId('studio-package-menu-duplicate-links')).toHaveTextContent('联系我们');
  });

  it('an empty duplicate says so, in words a whole one never uses', () => {
    const empty = draw({ ...WHOLE, success: false, copiedCount: 0 });
    cleanup();
    expect(empty).not.toBe(draw(WHOLE));
  });
});
