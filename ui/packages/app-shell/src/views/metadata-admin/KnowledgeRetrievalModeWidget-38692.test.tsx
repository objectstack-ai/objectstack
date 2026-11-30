// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38692 phase 1a: a knowledge source's `source.retrieval.mode`
 * row names the `knowledge-retrieval-mode` picker. It offers the modes the
 * source's store runs and names the store's default; a store that reports no
 * modes is said to declare none ("驱动未声明"); without the store's answer the
 * three modes are offered and the save judges the choice.
 */

// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/formula';
import '@objectstack/lint';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { knowledgeSourceForm } from '@objectstack/spec/ai';
import { WIDGETS, WIDGET_LABELLING, type WidgetContext } from './widgets';
import { storeRetrievalOf, type KnowledgeStoreRetrieval } from './knowledgeRetrieval';

afterEach(cleanup);

beforeAll(() => {
  // Radix Select reads pointer capture and scrolls the open item into view; jsdom has neither.
  for (const m of ['hasPointerCapture', 'setPointerCapture', 'releasePointerCapture'] as const) {
    if (!(m in Element.prototype)) {
      (Element.prototype as unknown as Record<string, unknown>)[m] = m === 'hasPointerCapture' ? () => false : () => {};
    }
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});

const Picker = WIDGETS['knowledge-retrieval-mode'];

function contextOf(store: KnowledgeStoreRetrieval | 'loading' | 'error'): WidgetContext {
  return {
    conditionScope: 'none',
    knowledgeRetrieval:
      store === 'loading'
        ? { status: 'loading' }
        : store === 'error'
          ? { status: 'error', message: 'index_status answered 403' }
          : { status: 'loaded', data: store },
  };
}

function open() {
  fireEvent.pointerDown(screen.getByTestId('knowledge-retrieval-mode'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
}

const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent);

describe('the published retrieval-mode row (objectstack#38692)', () => {
  it('names the picker, under source.retrieval', () => {
    type Row = { field?: string; widget?: string; fields?: Row[] };
    const found: Array<{ path: string; widget?: string }> = [];
    const walk = (list: Row[] | undefined, path: string) => {
      for (const row of list ?? []) {
        const at = path ? `${path}.${row.field}` : String(row.field);
        if (row.widget === 'knowledge-retrieval-mode') found.push({ path: at, widget: row.widget });
        walk(row.fields, at);
      }
    };
    for (const section of (knowledgeSourceForm as { sections?: Array<{ fields?: Row[] }> }).sections ?? []) walk(section.fields, '');
    expect(found).toEqual([{ path: 'source.retrieval.mode', widget: 'knowledge-retrieval-mode' }]);
  });

  it('declares control labelling, so the host label names the trigger', () => {
    expect(WIDGET_LABELLING['knowledge-retrieval-mode']).toBe('control');
  });
});

describe('knowledge-retrieval-mode widget (objectstack#38692)', () => {
  const turso: KnowledgeStoreRetrieval = { adapter: 'turso', mounted: true, modes: ['vector', 'keyword', 'hybrid'], default: 'hybrid' };

  it("offers the store's modes, and names which one its default is", async () => {
    render(<Picker value={undefined} onChange={() => {}} schema={{}} context={contextOf(turso)} />);
    expect(screen.getByTestId('knowledge-retrieval-mode')).toHaveTextContent('Store default (Hybrid (both))');
    open();
    await screen.findAllByRole('option');
    expect(optionNames()).toEqual([
      'Store default (Hybrid (both))',
      'Vector only (by meaning)',
      'Keyword only (by words)',
      'Hybrid (both)',
    ]);
  });

  it('offers only the modes a store lists', async () => {
    render(
      <Picker
        value={undefined}
        onChange={() => {}}
        schema={{}}
        context={contextOf({ adapter: 'vec', mounted: true, modes: ['vector'], default: 'vector' })}
      />,
    );
    open();
    await screen.findAllByRole('option');
    expect(optionNames()).toEqual(['Store default (Vector only (by meaning))', 'Vector only (by meaning)']);
  });

  it('a store that reports no modes: the default alone, and the sentence that it declares none', async () => {
    render(<Picker value={undefined} onChange={() => {}} schema={{}} context={contextOf({ adapter: 'memory', mounted: true })} />);
    expect(screen.getByTestId('knowledge-retrieval-mode-undeclared')).toHaveTextContent(
      'The store memory declares no retrieval modes, so leave this blank.',
    );
    open();
    await screen.findAllByRole('option');
    expect(optionNames()).toEqual(['Store default']);
  });

  it('a stored mode the store does not run is kept as its own option, flagged', async () => {
    render(<Picker value="keyword" onChange={() => {}} schema={{}} context={contextOf({ adapter: 'memory', mounted: true })} />);
    expect(screen.getByTestId('knowledge-retrieval-mode')).toHaveTextContent('Keyword only (by words) (this store does not run it)');
  });

  it('without the store answer (refused read, unmounted store, no host): the three modes', async () => {
    for (const context of [contextOf('error'), contextOf({ adapter: 'pgvector', mounted: false }), undefined]) {
      render(<Picker value={undefined} onChange={() => {}} schema={{}} context={context} />);
      expect(screen.queryByTestId('knowledge-retrieval-mode-undeclared')).toBeNull();
      open();
      await screen.findAllByRole('option');
      expect(optionNames()).toEqual(['Store default', 'Vector only (by meaning)', 'Keyword only (by words)', 'Hybrid (both)']);
      cleanup();
    }
  });

  it('a mode writes its name; the default removes the key', async () => {
    const onChange = vi.fn();
    render(<Picker value="hybrid" onChange={onChange} schema={{}} context={contextOf(turso)} />);
    open();
    fireEvent.click(await screen.findByRole('option', { name: 'Keyword only (by words)' }));
    expect(onChange).toHaveBeenLastCalledWith('keyword');
    cleanup();
    render(<Picker value="keyword" onChange={onChange} schema={{}} context={contextOf(turso)} />);
    open();
    fireEvent.click(await screen.findByRole('option', { name: 'Store default (Hybrid (both))' }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('is disabled while loading and read-only', () => {
    render(<Picker value="vector" onChange={() => {}} schema={{}} context={contextOf('loading')} />);
    expect(screen.getByDisplayValue('vector')).toBeDisabled();
    cleanup();
    render(<Picker value={undefined} onChange={() => {}} schema={{}} readOnly context={contextOf(turso)} />);
    expect(screen.getByTestId('knowledge-retrieval-mode')).toBeDisabled();
  });
});

describe('storeRetrievalOf — the store a source binds to, from an index_status answer', () => {
  const body = {
    success: true,
    data: {
      ok: true,
      details: {
        sources: [],
        adapters: [
          { id: 'turso', retrieval: { modes: ['vector', 'keyword', 'hybrid'], default: 'hybrid' } },
          { id: 'memory' },
        ],
        defaultAdapter: 'turso',
      },
    },
  };

  it("the named store, else the deployment's", () => {
    expect(storeRetrievalOf(body, 'memory')).toEqual({ adapter: 'memory', mounted: true });
    expect(storeRetrievalOf(body, undefined)).toEqual({
      adapter: 'turso',
      mounted: true,
      modes: ['vector', 'keyword', 'hybrid'],
      default: 'hybrid',
    });
  });

  it('a store not mounted, or none placed, is not mounted', () => {
    expect(storeRetrievalOf(body, 'pgvector')).toEqual({ adapter: 'pgvector', mounted: false });
    const unplaced = { success: true, data: { details: { adapters: [] } } };
    expect(storeRetrievalOf(unplaced, undefined)).toEqual({ mounted: false });
  });

  it('a body with no list of stores is a failed read, never an empty one', () => {
    expect(() => storeRetrievalOf({ success: true, data: { details: {} } }, undefined)).toThrow(/no list of stores/);
  });
});
