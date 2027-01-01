// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** A dataset member with no words of its own carries an optional tip where they are typed (objectstack#47371). */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DatasetMemberVocabulary } from './DatasetMemberVocabulary';

afterEach(() => cleanup());

it.each([
  ['neither', {}, false, true],
  ['synonyms', { synonyms: ['revenue'] }, false, false],
  ['a description', { description: 'All invoices.' }, false, false],
  ['neither, read-only', {}, true, false],
])('a member with %s', (_case, member, disabled, shown) => {
  render(<DatasetMemberVocabulary kind="measures" member={member} locale="en-US" disabled={disabled} onWrite={() => {}} />);
  expect(screen.queryByTestId('dataset-measures-vocabulary-tip') !== null).toBe(shown);
});
