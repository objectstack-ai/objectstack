/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The host's opt-in to a question before a record form saves
 * (objectstack#48224). Side-effect free, so a console shell provides it through
 * `@object-ui/plugin-form/core` without loading the form renderers; the forms
 * ask through `useFormSaveQuestion` in `./formSaveQuestion`.
 *
 * It covers a create too, which a write guard of the data source
 * (`ObjectStackAdapter.guardWrites`) does not: that one is told of updates only,
 * and has no form to go back to.
 */

import { createContext, type ComponentType } from 'react';

/** A save a form is about to send. */
export interface FormSave {
  objectName: string;
  mode: 'create' | 'edit';
  /** What the save writes: on an edit, only the fields that changed. */
  values: Readonly<Record<string, unknown>>;
  /** The record as the form read it; `null` on a create, and where the form read none. */
  before: Readonly<Record<string, unknown>> | null;
}

/** What the question draws inside the form's alert dialog: its title, its description and its two answers. */
export interface FormSaveQuestionProps {
  /** Send the save as it is. */
  onSave: () => void;
  /** Go back to the form: nothing is written and what was typed stays. */
  onReturn: () => void;
}

export interface FormSaveQuestion {
  Content: ComponentType<FormSaveQuestionProps>;
  /** The field that takes focus when the person goes back to the form. */
  returnToField?: string;
}

export interface FormSaveQuestionHost {
  /** The question to put before `save`, or `null` to send it at once. A failure sends it: the question is a courtesy and no rule. */
  ask: (save: FormSave) => Promise<FormSaveQuestion | null> | null;
}

/** Unprovided, no form asks anything. */
export const FormSaveQuestionContext = createContext<FormSaveQuestionHost | null>(null);
