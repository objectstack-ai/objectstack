// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The language a resumed leg answers in.
 *
 * A run keeps the language of the person who started it
 * (`AutomationContext.locale`) for as long as it lives. Whoever continues it
 * reads what the next steps answer: the refusal a write met, the sentence of a
 * refusing `end`, the next screen. So the leg a resume runs carries the
 * sender's language (`ResumeSignal.locale`) as its `locale`, and the run's own
 * beside it, under a key of this module. What a pause
 * stores is the run's: {@link asTheRunKeeps} gives a context back as the run
 * keeps it, and the next leg, whoever or whatever resumes it, starts from
 * there. What the leg said is recorded as it was told: a refusing `end`'s
 * sentence, and a refused write's message in the run's error and step log, stay
 * in the sender's language.
 *
 * The run's own rides every spread of the context, so a child the leg starts
 * (`subflow`, `map`) answers in the same language and is stored with the
 * starter's too. The key is a symbol: no transport, stored row or flow
 * definition can spell it.
 *
 * Presentation only. Nothing here reads or moves who the run acts for.
 *
 * ⛔ Not for a text other people read: a field value marked as text is in the
 * organization's language (`FlowExtensions#organizationLocale`) and a
 * notification in its recipient's, and neither reads the context's `locale`.
 */

import type { AutomationContext, ResumeSignal, ScreenSpec } from '@objectstack/spec/contracts';

/** On a leg's context: the run's own `locale`, `undefined` when it has none. Present only where a resume named a language. */
const RUN_LOCALE = Symbol('objectstack.automation.resume.runLocale');
/** On a screen shown in the caller's language: its texts in the run's own. */
const RUN_LOCALE_TEXTS = Symbol('objectstack.automation.resume.runLocaleTexts');

type Marked = { [RUN_LOCALE]?: string | undefined };
type ScreenTexts = Pick<ScreenSpec, 'title' | 'description'>;

/** The context of the leg `signal` resumes: in the sender's language when it names one, else `context` itself. */
export function answeredInLanguageOf(signal: ResumeSignal, context: AutomationContext): AutomationContext {
    const { locale } = signal;
    if (typeof locale !== 'string' || locale.trim() === '') return context;
    return { ...context, locale: locale.trim(), [RUN_LOCALE]: asTheRunKeeps(context)?.locale } as AutomationContext;
}

/** The language the resume behind `context` was sent in, or `undefined` for a leg that answers in the run's own. */
export function answerLanguageOf(context: AutomationContext | undefined): string | undefined {
    return context && RUN_LOCALE in context ? context.locale : undefined;
}

/** `context` with the run's own language back in place: itself when no resume named another. */
export function asTheRunKeeps<C extends AutomationContext | undefined>(context: C): C {
    if (!context || !(RUN_LOCALE in context)) return context;
    const { [RUN_LOCALE]: own, locale: _answer, ...rest } = context as AutomationContext & Marked;
    return { ...rest, ...(own !== undefined ? { locale: own } : {}) } as unknown as C;
}

/**
 * A screen's texts as `render` words them for `context`. The answer shows them
 * in the caller's language; the pause is read again by whoever opens the run
 * next, so it is stored with them in the run's own ({@link screenTheRunKeeps}).
 */
export function screenTexts(context: AutomationContext, render: (context: AutomationContext) => ScreenTexts): ScreenTexts {
    const shown = render(context);
    const kept = asTheRunKeeps(context);
    return kept === context || kept.locale === context.locale ? shown : Object.assign(shown, { [RUN_LOCALE_TEXTS]: render(kept) });
}

/** `screen` as the run stores it: itself when its texts were worded once. */
export function screenTheRunKeeps(screen: ScreenSpec | undefined): ScreenSpec | undefined {
    if (!screen || !(RUN_LOCALE_TEXTS in screen)) return screen;
    const { [RUN_LOCALE_TEXTS]: texts, ...rest } = screen as ScreenSpec & { [RUN_LOCALE_TEXTS]: ScreenTexts };
    return { ...rest, ...texts };
}
