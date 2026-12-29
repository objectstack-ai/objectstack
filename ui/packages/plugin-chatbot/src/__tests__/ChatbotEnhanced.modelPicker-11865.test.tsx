/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The composer's model picker picks with the shared `Select` (objectui#11865).
 *
 * The control was a browser-native select beside the shared Radix `Select`
 * the rest of the console picks with. The card asks for one control for one
 * kind of choice, surface by surface.
 *
 * What is pinned:
 *   - it IS the primitive (a Radix combobox trigger, with no visible native
 *     select beside it), keeps its accessible name, the `aria-label` the
 *     `model` label gives it, shows the model in force and lists the native
 *     control's options, with their text, in their order;
 *   - every option writes what the native control wrote: the model's `id`,
 *     handed to `onModelChange`, compared as JSON text over three selections
 *     (none, so the first model is in force; an offered model; a model none
 *     of the options carries). Re-picking the current model writes nothing;
 *   - a selected model none of the options carries is what the trigger shows;
 *   - the keyboard alone opens the picker and selects, inside the composer's
 *     form, without sending the draft;
 *   - the read-only transcript has no composer, so no picker, as before.
 *
 * DIRECTION, observed against the native control: every pin here reads the
 * control as the primitive's trigger, so each is red there except the name
 * row and the read-only row (green there by design: they keep a behaviour,
 * the `aria-label` name and the composer-less transcript). What makes the
 * write rows guards of "the conversion changed nothing the composer writes" is
 * the literal each compares against: a `change` event on the pre-conversion
 * native control wrote that same JSON, read once on this component with these
 * fixtures. That probe's `change` event fired for the current option too,
 * which a browser's native select does not do, so the re-pick rows pin the
 * primitive.
 */

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { ChatbotEnhanced } from '../ChatbotEnhanced';

afterEach(() => cleanup());

const MODELS = [
  { id: 'gpt-4o-mini', label: 'GPT-4o mini', provider: 'openai' },
  { id: 'claude-3-5-sonnet', label: 'Claude 3.5', provider: 'anthropic' },
  { id: 'local-llm' },
];

const SELECTIONS: Record<string, string | undefined> = {
  unset: undefined,
  claude: 'claude-3-5-sonnet',
  ghost: 'ghost-model',
};

function mount(selected: string | undefined, extra: Record<string, unknown> = {}) {
  const onModelChange = vi.fn();
  const onSendMessage = vi.fn();
  const view = render(
    <ChatbotEnhanced
      models={MODELS}
      selectedModelId={selected}
      onModelChange={onModelChange}
      onSendMessage={onSendMessage}
      {...extra}
    />,
  );
  return { onModelChange, onSendMessage, view, trigger: () => screen.getByRole('combobox', { name: 'Model' }) };
}

async function openPicker(trigger: HTMLElement): Promise<HTMLElement[]> {
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const listbox = await screen.findByRole('listbox');
  return within(listbox).getAllByRole('option');
}

async function pick(trigger: HTMLElement, label: string): Promise<void> {
  const options = await openPicker(trigger);
  const option = options.find((o) => o.textContent === label);
  if (!option) throw new Error(`the picker lists no "${label}": ${options.map((o) => o.textContent).join(' | ')}`);
  fireEvent.click(option);
}

/**
 * [selection, option label, what the native control handed `onModelChange`].
 * `null` marks the model in force: re-picking it writes nothing.
 */
const WRITES: ReadonlyArray<readonly [string, string, string | null]> = [
  ['unset', 'GPT-4o mini · openai', null],
  ['unset', 'Claude 3.5 · anthropic', '[["claude-3-5-sonnet"]]'],
  ['unset', 'local-llm', '[["local-llm"]]'],
  ['claude', 'GPT-4o mini · openai', '[["gpt-4o-mini"]]'],
  ['claude', 'Claude 3.5 · anthropic', null],
  ['claude', 'local-llm', '[["local-llm"]]'],
  ['ghost', 'GPT-4o mini · openai', '[["gpt-4o-mini"]]'],
  ['ghost', 'Claude 3.5 · anthropic', '[["claude-3-5-sonnet"]]'],
  ['ghost', 'local-llm', '[["local-llm"]]'],
];

describe('ChatbotEnhanced — the model picker is the shared Select (objectui#11865)', () => {
  it('is the primitive, keeps its name, shows the model in force, and lists the native options in order', async () => {
    const { trigger, view } = mount(SELECTIONS.claude);
    expect(trigger().tagName).toBe('BUTTON');
    // Radix mirrors the value into a hidden native select inside a form; none is visible.
    expect(view.container.querySelectorAll('select:not([aria-hidden="true"])')).toHaveLength(0);
    // objectstack#35445 — the closed trigger names the model alone; the list keeps the provider.
    expect(trigger().textContent).toBe('Claude 3.5');
    const options = await openPicker(trigger());
    expect(options.map((o) => o.textContent)).toEqual(['GPT-4o mini · openai', 'Claude 3.5 · anthropic', 'local-llm']);
  });

  it('with no selection the first model is in force', () => {
    expect(mount(SELECTIONS.unset).trigger().textContent).toBe('GPT-4o mini');
  });

  it('takes its name from the `model` label', () => {
    mount(SELECTIONS.unset, { labels: { model: 'Modèle' } });
    expect(screen.getByRole('combobox', { name: 'Modèle' })).toHaveAttribute('aria-label', 'Modèle');
  });

  it.each(WRITES)('selection "%s", picking "%s" writes what the native control wrote', async (selection, label, json) => {
    const { onModelChange, trigger } = mount(SELECTIONS[selection]);
    await pick(trigger(), label);
    expect(JSON.stringify(onModelChange.mock.calls)).toBe(json ?? '[]');
  });

  it('a selected model none of the options carries is what the trigger shows, and re-picking it writes nothing', async () => {
    const { onModelChange, trigger } = mount(SELECTIONS.ghost);
    // The native control showed the first model here.
    expect(trigger().textContent).toBe('ghost-model');
    const options = await openPicker(trigger());
    expect(options.map((o) => o.textContent)).toEqual(['ghost-model', 'GPT-4o mini · openai', 'Claude 3.5 · anthropic', 'local-llm']);
    fireEvent.click(options[0]);
    expect(onModelChange).not.toHaveBeenCalled();
  });

  it('Enter opens the picker and Enter on a model selects it, without sending the draft', async () => {
    const { onModelChange, onSendMessage, trigger } = mount(SELECTIONS.unset);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a draft' } });
    fireEvent.keyDown(trigger(), { key: 'Enter' });
    const listbox = await screen.findByRole('listbox');
    fireEvent.keyDown(within(listbox).getByRole('option', { name: 'local-llm' }), { key: 'Enter' });
    expect(onModelChange.mock.calls).toEqual([['local-llm']]);
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('the read-only transcript has no composer, so no picker', () => {
    mount(SELECTIONS.claude, { readOnly: true });
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('the composer footer reads in one line and names its 「+」 (objectstack#35445)', () => {
  it('the attachment 「+」 is named Add attachment, and so is the item it opens', () => {
    mount(SELECTIONS.claude, { enableFileUpload: true });
    const plus = screen.getByRole('button', { name: 'Add attachment' });
    expect(plus).toBe(screen.getByTestId('composer-add-attachment'));
    fireEvent.keyDown(plus, { key: 'Enter' });
    expect(screen.getByRole('menuitem', { name: 'Add attachment' })).toBeInTheDocument();
  });

  it('the key hint never wraps and never shrinks; the model picker is the part that gives way', () => {
    mount(SELECTIONS.claude, { labels: { sendHint: 'to send', newlineHint: 'for a new line' } });
    const hint = screen.getByTestId('composer-key-hint');
    expect(hint).toHaveClass('whitespace-nowrap', 'shrink-0');
    expect(hint).toHaveTextContent('to send·Shift+for a new line');
    const trigger = screen.getByRole('combobox', { name: 'Model' });
    expect(trigger).toHaveClass('min-w-0');
    expect(trigger.className).toMatch(/\bmax-w-\[/);
    expect(within(trigger).getByTestId('model-picker-value')).toHaveClass('truncate');
  });
});

describe('the closed picker shows the tier name alone when the model carries one (objectstack#35578)', () => {
  // The composite label cloud serves (tier · model name), beside the tier name alone.
  const TIERED = [
    { id: 'haiku', label: 'Fast · Claude Haiku 5.5', tierLabel: 'Fast' },
    { id: 'sonnet', label: 'Advanced · Claude Sonnet 5' },
  ];

  it('a model with a tier name: the trigger reads the tier name only; its full label is the title and the list row', async () => {
    const { trigger } = mount('haiku', { models: TIERED });
    expect(within(trigger()).getByTestId('model-picker-value').textContent).toBe('Fast');
    expect(trigger()).toHaveAttribute('title', 'Fast · Claude Haiku 5.5');
    const options = await openPicker(trigger());
    expect(options.map((o) => o.textContent)).toEqual(['Fast · Claude Haiku 5.5', 'Advanced · Claude Sonnet 5']);
  });

  it('a model without one: the trigger reads its label, as before', () => {
    const { trigger } = mount('sonnet', { models: TIERED });
    expect(within(trigger()).getByTestId('model-picker-value').textContent).toBe('Advanced · Claude Sonnet 5');
    expect(trigger()).toHaveAttribute('title', 'Advanced · Claude Sonnet 5');
  });

  it('picking from the list still writes the model id', async () => {
    const { onModelChange, trigger } = mount('haiku', { models: TIERED });
    await pick(trigger(), 'Advanced · Claude Sonnet 5');
    expect(onModelChange.mock.calls).toEqual([['sonnet']]);
  });
});

describe('a picked model survives the composer\'s send (objectstack#37831)', () => {
  /**
   * The host holds the pick, as every chat host does (ADR-0028): what the
   * picker writes comes back as `selectedModelId`, and the send reads the
   * model in force at that moment. Each send goes through the composer's real
   * form submit (Enter in the box), never a direct `onSendMessage` call: the
   * submit is where the pick was lost. The composer used to clear its box with
   * `form.reset()`, and the Radix `Select` in the same form answers a reset by
   * writing its first-render value (the default model) back through
   * `onValueChange`. Ablation: restoring `form.reset()` in `handleSubmit`
   * (`elements/prompt-input.tsx`) reds the picked row; the CONTROL row stays green.
   */
  function mountHeld() {
    const writes: string[] = [];
    const sends: Array<[string, string]> = [];
    function Host() {
      const [held, setHeld] = React.useState<string | undefined>(undefined);
      const inForce = held ?? MODELS[0].id;
      return (
        <ChatbotEnhanced
          models={MODELS}
          selectedModelId={inForce}
          onModelChange={(id: string) => {
            writes.push(id);
            setHeld(id);
          }}
          onSendMessage={(text: string) => {
            sends.push([text, inForce]);
          }}
        />
      );
    }
    render(<Host />);
    return { writes, sends, trigger: () => screen.getByRole('combobox', { name: 'Model' }) };
  }

  async function sendTyped(text: string, sentBefore: number, sends: unknown[]): Promise<void> {
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(sends).toHaveLength(sentBefore + 1));
  }

  it('picked: the picker still shows the pick after each send, and every later send carries it', async () => {
    const { writes, sends, trigger } = mountHeld();
    await pick(trigger(), 'Claude 3.5 · anthropic');
    await sendTyped('first', 0, sends);
    expect(within(trigger()).getByTestId('model-picker-value').textContent).toBe('Claude 3.5');
    await sendTyped('second', 1, sends);
    expect(within(trigger()).getByTestId('model-picker-value').textContent).toBe('Claude 3.5');
    // The one write is the user's pick: the sends wrote nothing.
    expect(writes).toEqual(['claude-3-5-sonnet']);
    expect(sends).toEqual([
      ['first', 'claude-3-5-sonnet'],
      ['second', 'claude-3-5-sonnet'],
    ]);
    // The send still clears the box.
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  });

  it('CONTROL — no pick: the first model is in force before and after a send, and nothing is written', async () => {
    const { writes, sends, trigger } = mountHeld();
    await sendTyped('first', 0, sends);
    expect(within(trigger()).getByTestId('model-picker-value').textContent).toBe('GPT-4o mini');
    expect(writes).toEqual([]);
    expect(sends).toEqual([['first', 'gpt-4o-mini']]);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  });
});
