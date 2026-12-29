/**
 * An object that takes no comments (`enable.feeds: false`) offers no 讨论 chip
 * in the record page's stream (objectstack#46632): it held an empty list.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { DiscussionContextProvider, RecordContextProvider } from '@object-ui/react';
import { RecordActivityRenderer } from '../renderers/record-activity';
import { DefaultRecordPageContext } from '../defaultRecordPage';

afterEach(cleanup);

function chips(enable: Record<string, boolean> | undefined) {
  const { container } = render(
    <RecordContextProvider objectName="task" recordId="T1" data={{ id: 'T1' }} objectSchema={{ name: 'task', enable } as any}>
      <DefaultRecordPageContext.Provider value>
        <DiscussionContextProvider items={[{ id: 'a1', type: 'task', actor: 'Dev', body: 'Logged a call', createdAt: '2026-10-28T10:20:00Z' }] as any[]} loading={false}>
          <RecordActivityRenderer schema={{ type: 'record:activity', showCompleted: true } as any} />
        </DiscussionContextProvider>
      </DefaultRecordPageContext.Provider>
    </RecordContextProvider>,
  );
  return Array.from(container.querySelectorAll('[data-stream-filter]')).map((chip) => chip.getAttribute('data-stream-filter'));
}

describe('the chips of the stream (objectstack#46632)', () => {
  it('leaves out 讨论 where the object takes no comments', () => {
    expect(chips({ feeds: false })).toEqual(['all', 'activity', 'changes']);
  });

  it('keeps it where nothing is declared', () => {
    expect(chips(undefined)).toEqual(['all', 'activity', 'discussion', 'changes']);
  });
});
