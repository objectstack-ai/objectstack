import { test, expect, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * GEOMETRY pin for the form field controls' phone touch floor (objectstack#29072).
 *
 * At 375×812 and 390×844 the create / edit form drew 40 px inputs, select and
 * lookup triggers, 32 px calendar days and 28 px date-picker buttons. The fix
 * gives each control `PHONE_TOUCH_HEIGHT` / `PHONE_TOUCH_SQUARE`, and the
 * calendar a 44 px cell below `sm`.
 *
 * ⚠️ A Playwright spec and not a vitest test for the reason
 * `record-path-phone-row.spec.ts` gives: jsdom has no layout engine. The
 * class-shape half sits beside the widgets in
 * `touchTarget.formControls-29072.test.tsx`.
 *
 * objectstack#42817 added the controls this fixture did not hold: the checkbox
 * and the switch, the location field's two boxes and its "Use my location"
 * button, the image field's upload button and the tag input. The checkbox and
 * the switch keep their drawing and take the tap on an `::after`, which no
 * bounding box reads, so theirs is measured by hit-testing the page.
 *
 * objectstack#42965 added the button that removes a tag, which takes its tap the
 * same way, and the form renderer's own Cancel, Reset and Submit buttons; then
 * the wizard form's step buttons and the filter builder's list of values.
 *
 * objectstack#43658 holds the wizard's row of step buttons inside the form in
 * every language the console ships, with the text of the shipped catalogues.
 *
 * objectstack#43838 holds the wizard's step indicator and its two arrows to the
 * page's direction: right to left they are the mirror of left to right. objectstack#43887
 * holds the indicator's lines clear of the steps' names, few or many, short or long.
 *
 * objectstack#43707 and #43709 hold a row of the advanced filter: its date box
 * has room for the longest date and time, and its other controls are 44 px.
 *
 * REAL, read out of the source at run time: the two tokens, the primitives'
 * base classes, each control's own, and the calendar's cell-size classes (the
 * primitive's default and the date picker's override) — plus real Tailwind
 * compiled from the installed `tailwindcss` for exactly those candidates.
 * FIXTURE: the element tree.
 */

const REPO_ROOT = uiRoot();
const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8');

function grab(file: string, re: RegExp, mustContain: string[]): string {
  const m = read(file).match(re);
  if (!m) throw new Error(`${file}: nothing matched ${re}`);
  for (const token of mustContain) {
    if (!m[1].split(/\s+/).includes(token)) {
      throw new Error(`${file}: ${re} matched "${m[1]}", which does not carry "${token}".`);
    }
  }
  return m[1];
}

const WIDGETS = 'packages/fields/src/widgets';
const TOUCH = `${WIDGETS}/touchTarget.ts`;
const FORM = 'packages/components/src/renderers/form/form.tsx';
const WIZARD = 'packages/plugin-form/src/WizardForm.tsx';
const FILTER = 'packages/components/src/custom/filter-builder.tsx';
const CLS = {
  height: grab(TOUCH, /PHONE_TOUCH_HEIGHT = '([^']+)'/, ['min-h-[44px]', 'sm:min-h-0']),
  square: grab(TOUCH, /PHONE_TOUCH_SQUARE = '([^']+)'/, ['min-w-[44px]', 'sm:min-w-0']),
  input: grab('packages/components/src/ui/input.tsx', /"(flex h-10 w-full[^"]+)"/, ['h-10']),
  iconButton: grab('packages/components/src/ui/button.tsx', /icon: "([^"]+)"/, ['h-10']),
  calendarRoot: grab('packages/components/src/ui/calendar.tsx', /"(bg-background group\/calendar p-3 [^"]+)"/, ['[--cell-size:2rem]']),
  pickerCell: grab(
    'packages/fields/src/widgets/date-picker/DatePickerField.tsx',
    /className="(\[--cell-size:[^"]+)"/,
    ['[--cell-size:2.75rem]', 'sm:[--cell-size:2rem]'],
  ),
  buttonBase: grab('packages/components/src/ui/button.tsx', /cva\(\s*"([^"]+)"/, ['inline-flex', 'items-center']),
  checkbox: grab('packages/components/src/ui/checkbox.tsx', /"(grid place-content-center peer [^"]+)"/, ['h-4', 'w-4']),
  switch: grab('packages/components/src/ui/switch.tsx', /"(peer inline-flex h-6 [^"]+)"/, ['h-6', 'w-11']),
  toggleRow: grab(`${WIDGETS}/BooleanField.tsx`, /const ROW_CLASS = '([^']+)'/, ['max-sm:relative']),
  tapArea: grab(`${WIDGETS}/BooleanField.tsx`, /const TAP_AREA_CLASS =\s*"([^"]+)"/, ['max-sm:after:absolute', 'max-sm:after:size-11']),
  locationRow: grab(`${WIDGETS}/LocationField.tsx`, /<div className="(flex flex-wrap items-center gap-2)"/, ['gap-2']),
  badge: grab('packages/components/src/ui/badge.tsx', /"(inline-flex items-center whitespace-nowrap [^"]+)"/, ['px-2.5', 'py-0.5', 'text-xs']),
  tagsBox: grab(`${WIDGETS}/TagsField.tsx`, /const BOX_CLASS =\s*'([^']+)'/, ['flex-wrap', 'p-1.5']),
  tagsInput: grab(`${WIDGETS}/TagsField.tsx`, /const DRAFT_INPUT_CLASS =\s*'([^']+)'/, ['h-7']),
  tag: grab(`${WIDGETS}/TagsField.tsx`, /const TAG_CLASS =\s*'([^']+)'/, ['gap-1']),
  tagRemove: grab(`${WIDGETS}/TagsField.tsx`, /const REMOVE_CLASS =\s*"([^"]+)"/, ['ms-0.5']),
  formActions: grab(FORM, /`(flex flex-col sm:flex-row gap-2) \$\{/, ['flex-col', 'sm:flex-row']),
  formCancel: grab(FORM, /onClick=\{handleCancel\}[^>]*?className="([^"]+)"/, ['w-full', 'sm:w-auto']),
  formReset: grab(FORM, /type="reset"[^>]*?className="([^"]+)"/, ['w-full', 'sm:w-auto']),
  formSubmit: grab(FORM, /type="submit"[^>]*?className="([^"]+)"/, ['w-full', 'sm:w-auto']),
  wizardBar: grab(WIZARD, /\{\/\* Navigation Buttons \*\/\}\s*<div className="([^"]+)"/, ['flex', 'justify-between']),
  wizardSteps: grab(WIZARD, /<div className="([^"]+)">\s*\{\/\* Step counter \*\/\}/, ['flex', 'gap-2']),
  wizardMoves: grab(WIZARD, /<div className="([^"]+)">\s*\{!isFirstStep && \(/, ['flex', 'gap-2']),
  wizardCounter: grab(WIZARD, /\{\/\* Step counter \*\/\}\s*<span className="([^"]+)"/, ['text-sm']),
  wizardBackIcon: grab(WIZARD, /<ChevronLeft className="([^"]+)" \/>\s*\{schema\.prevText/, ['w-4']),
  wizardNextIcon: grab(WIZARD, /\{schema\.nextText [^}]*\}\s*<ChevronRight className="([^"]+)"/, ['w-4']),
  stepList: grab(WIZARD, /<ol className="([^"]+)">\s*\{schema\.sections\.map/, ['flex']),
  step: grab(WIZARD, /'(relative flex-1[^']*)',\s*index !== totalSteps - 1/, ['relative']),
  stepBeforeAnother: grab(WIZARD, /index !== totalSteps - 1 && '([^']+)'/, []),
  stepLine: grab(WIZARD, /className="(absolute [^"]+)"\s*aria-hidden="true"/, ['h-0.5']),
  stepButton: grab(WIZARD, /'(group relative [^']+)'/, ['flex', 'items-center']),
  stepCircle: grab(WIZARD, /'(flex h-6 w-6 [^']+)'/, ['rounded-full']),
  stepLabel: grab(WIZARD, /\{\/\* Step label \*\/\}\s*<span className="([^"]+)"/, ['hidden', 'sm:block']),
  wizardCancel: grab(WIZARD, /onClick=\{handleCancel\}\s*className="([^"]+)"/, ['min-h-[44px]']),
  wizardBack: grab(WIZARD, /onClick=\{handlePrev\}\s*className="([^"]+)"/, ['min-h-[44px]']),
  wizardNext: grab(WIZARD, /form=\{stepFormId\}\s*disabled=\{!!closedAffordance\}\s*className="([^"]+)"/, ['min-h-[44px]']),
  wizardSubmit: grab(WIZARD, /form=\{stepFormId\}\s*disabled=\{submitting [^}]*\}\s*className="([^"]+)"/, ['min-h-[44px]']),
  valuesBox: grab(FILTER, /const VALUE_LIST_BOX_CLASS =\s*"([^"]+)"/, ['flex-wrap', 'p-1.5']),
  valuesTag: grab(FILTER, /const VALUE_LIST_TAG_CLASS =\s*"([^"]+)"/, ['gap-1']),
  valuesText: grab(FILTER, /<span className="([^"]+)">\{String\(v\)\}<\/span>/, ['truncate']),
  valuesRemove: grab(FILTER, /const VALUE_LIST_REMOVE_CLASS =\s*"([^"]+)"/, ['ms-0.5']),
  valuesIcon: grab(FILTER, /className=\{VALUE_LIST_REMOVE_CLASS\}[\s\S]*?<X className="([^"]+)"/, ['h-3', 'w-3']),
  valuesInput: grab(FILTER, /const VALUE_LIST_INPUT_CLASS =\s*"([^"]+)"/, ['h-7']),
  filterRow: grab(FILTER, /<div key=\{condition\.id\} className="([^"]+)">/, ['flex', 'gap-2']),
  filterGrid: grab(FILTER, /<div key=\{condition\.id\} className="[^"]+">\s*<div className="([^"]+)">/, ['grid', 'grid-cols-12']),
  filterFieldCell: grab(FILTER, /const fieldSpan = pairsWith \? "[^"]+" : "([^"]+)"/, ['col-span-4']),
  filterCell: grab(FILTER, /const span = pairsWith \? "[^"]+" : "([^"]+)"/, ['col-span-4']),
  filterDateCell: grab(FILTER, /takesOwnLine\(inputType\) && \(pair [^\n]*\) return "([^"]+)"/, ['col-span-12']),
  filterPairCell: grab(FILTER, /return pair \? cn\(span, "([^"]+)"\) : span/, ['max-sm:col-span-12']),
  filterChoice: grab(FILTER, /<SelectTrigger\s+className="([^"]+)"\s+aria-label=\{t\('filterBuilder\.value'\)\}/, ['h-9']),
  filterDate: grab(FILTER, /<Widget\s[\s\S]*?className=\{cn\("([^"]+)", className\)\}/, ['h-9', 'text-sm']),
  filterNumber: grab(FILTER, /<Input\s+type=\{inputType\}\s+className=\{cn\(\s*"([^"]+)"/, ['h-9']),
  filterOption: grab(FILTER, /className=\{cn\(\s*"([^"]+)",\s*isChecked \?/, ['py-1']),
  filterRecord: grab(FILTER, /className=\{cn\(\s*"([^"]+)",[^)]*?\)\}\s*data-testid=\{`lookup-picker-/, ['h-9', 'px-3']),
  filterRecordClear: grab(FILTER, /const LOOKUP_CLEAR_CLASS =\s*"([^"]+)"/, ['absolute', 'h-3.5']),
  filterRemove: grab(FILTER, /className="([^"]+)"\s*onClick=\{\(\) => removeCondition/, ['h-9', 'w-9']),
  selectTrigger: grab('packages/components/src/ui/select.tsx', /"(flex h-10 w-full items-center justify-between [^"]+)"/, ['h-10']),
  dateBox: grab(`${WIDGETS}/date-picker/DatePickerField.tsx`, /cn\(PHONE_TOUCH_HEIGHT, '([^']+)', domProps\.className\)/, ['pe-24', 'sm:pe-16']),
};

/**
 * Each control's own size, and the token it adds, read at the element that
 * writes them: a control that drops its token fails here by name instead of
 * being measured with a token the widget no longer carries.
 */
grab(`${WIDGETS}/BooleanField.tsx`, /(<div className=\{cn\(ROW_CLASS, PHONE_TOUCH_SQUARE\)\}>\s*<Checkbox)/, ['PHONE_TOUCH_SQUARE)}>']);
grab(`${WIDGETS}/BooleanField.tsx`, /(<div className=\{cn\(ROW_CLASS, PHONE_TOUCH_SQUARE\)\}>\s*<Switch)/, ['PHONE_TOUCH_SQUARE)}>']);
grab(`${WIDGETS}/LocationField.tsx`, /(cn\('w-32', PHONE_TOUCH_HEIGHT)/, ['PHONE_TOUCH_HEIGHT']);
grab(`${WIDGETS}/LocationField.tsx`, /(cn\('h-8 w-8 shrink-0', PHONE_TOUCH_SQUARE\))/, ['PHONE_TOUCH_SQUARE)']);
grab(`${WIDGETS}/ImageField.tsx`, /(cn\('w-full', PHONE_TOUCH_HEIGHT\))/, ['PHONE_TOUCH_HEIGHT)']);
grab(`${WIDGETS}/TagsField.tsx`, /(cn\(DRAFT_INPUT_CLASS, PHONE_TOUCH_HEIGHT\))/, ['PHONE_TOUCH_HEIGHT)']);
grab(`${WIDGETS}/TagsField.tsx`, /(cn\(BOX_CLASS, className\))/, ['className)']);
grab(`${WIDGETS}/TagsField.tsx`, /<Badge key=\{tag\} variant="secondary" className=\{(TAG_CLASS)\}/, ['TAG_CLASS']);
grab(`${WIDGETS}/TagsField.tsx`, /<button[^<]*className=\{(REMOVE_CLASS)\}/, ['REMOVE_CLASS']);
grab(FILTER, /className=\{(VALUE_LIST_BOX_CLASS)\}/, ['VALUE_LIST_BOX_CLASS']);
grab(FILTER, /<Badge [^>]*variant="secondary" className=\{(VALUE_LIST_TAG_CLASS)\}/, ['VALUE_LIST_TAG_CLASS']);
grab(FILTER, /className=\{(VALUE_LIST_INPUT_CLASS)\}/, ['VALUE_LIST_INPUT_CLASS']);
grab(FILTER, /<button\s+type="button"\s+className=\{(LOOKUP_CLEAR_CLASS)\}/, ['LOOKUP_CLEAR_CLASS']);
grab(FILTER, /<div className="(relative flex w-full)">\s*<PopoverTrigger asChild>/, ['relative']);

/** Tailwind-merge's effect on an `Input` whose className names its own sizes. */
const without = (cls: string, re: RegExp) => cls.split(/\s+/).filter((t) => !re.test(t)).join(' ');

const mergedCalendarRoot = CLS.calendarRoot
  .split(/\s+/)
  .filter((t) => !t.startsWith('[--cell-size:'))
  .join(' ');

/** The tag field's own tree: the box, one chip with its remove button per tag, the draft input. */
const tagField = (tags: string[], inputId: string) =>
  `<div class="${CLS.tagsBox}">` +
  tags.map((t) => `<div data-tag class="${CLS.badge} ${CLS.tag}">${t}<button type="button" aria-label="Remove ${t}" class="${CLS.tagRemove}">×</button></div>`).join('') +
  `<input id="${inputId}" class="${without(CLS.input, /^(h-|p[xy]?-|border|bg-|w-|focus-visible:ring-2)/)} w-full ${CLS.tagsInput} ${CLS.height}" /></div>`;

/** A form column at phone width (the dialog body's 16 px gutters) holding the controls. */
const fixture = () =>
  '<div style="padding:0 16px">' +
  `<input id="input" class="${CLS.input} ${CLS.height}" />` +
  `<div style="position:relative;margin-top:8px"><input class="${CLS.input} ${CLS.height}" />` +
  `<button id="dateTrigger" class="h-7 w-7 ${CLS.square}" style="position:absolute;right:4px;top:0"></button></div>` +
  `<button id="browse" class="${CLS.iconButton} ${CLS.square}"></button>` +
  // The calendar: the primitive's root class merged with the date picker's
  // override the way `cn` merges them (tailwind-merge keeps the LATER
  // `[--cell-size:…]`); seven day cells in one row.
  `<div id="calendar" class="${mergedCalendarRoot} ${CLS.pickerCell}" style="display:inline-block">` +
  '<div id="week" style="display:flex">' +
  Array.from({ length: 7 }, (_, i) => `<button class="size-(--cell-size)">${i + 1}</button>`).join('') +
  '</div></div>' +
  // objectstack#42817, stacked the way a form stacks its rows. The image field
  // sits against the switch, so an area that spills over is hit there.
  `<div class="${CLS.toggleRow} ${CLS.square}"><button id="checkbox" class="${CLS.checkbox} ${CLS.tapArea}"></button></div>` +
  `<div class="${CLS.toggleRow} ${CLS.square}"><button id="switch" class="${CLS.switch} ${CLS.tapArea}"></button></div>` +
  `<button id="upload" class="${CLS.buttonBase} h-10 px-4 w-full ${CLS.height}">Upload image</button>` +
  `<div class="${CLS.locationRow}">` +
  `<input id="latitude" class="${without(CLS.input, /^w-/)} w-32 ${CLS.height}" />` +
  `<input id="longitude" class="${without(CLS.input, /^w-/)} w-32 ${CLS.height}" />` +
  `<button id="locate" class="${CLS.buttonBase} h-8 w-8 shrink-0 ${CLS.square}"></button></div>` +
  tagField(['Renewal'], 'tagInput') +
  '</div>';

const LONG_TAG = 'Renewal at risk because the customer moved its budget review to next spring';
const TAG_SETS: Record<string, string[]> = {
  one: ['Renewal'],
  several: ['Renewal', 'Enterprise', 'EMEA', 'Needs legal review', 'Q1', 'Partner led'],
  long: ['Renewal', LONG_TAG, 'EMEA'],
};

/** A form that ends in the tag field, with the form renderer's action bar under it. */
const tagForm = (tags: string[]) =>
  '<form style="padding:0 16px">' +
  tagField(tags, 'draft') +
  `<div class="${CLS.formActions} mt-6">` +
  `<button id="cancel" type="button" class="${CLS.buttonBase} h-10 px-4 py-2 ${CLS.formCancel}">Cancel</button>` +
  `<button id="reset" type="reset" class="${CLS.buttonBase} h-10 px-4 py-2 ${CLS.formReset}">Reset</button>` +
  `<button id="submit" type="submit" class="${CLS.buttonBase} h-10 px-4 py-2 ${CLS.formSubmit}">Update</button>` +
  '</div></form>';

/** The filter builder's list of values: the same tree as the tag field, with an icon in the remove button. */
const valueList = (values: string[], boxWidth = '100%') =>
  '<form style="padding:0 16px">' +
  `<div class="${CLS.valuesBox}" style="width:${boxWidth}">` +
  values.map((v) => `<div data-tag class="${CLS.badge} ${CLS.valuesTag}"><span class="${CLS.valuesText}">${v}</span>` +
    `<button type="button" aria-label="Remove ${v}" class="${CLS.valuesRemove}"><svg class="${CLS.valuesIcon}" viewBox="0 0 24 24"></svg></button></div>`).join('') +
  `<input id="draft" class="${without(CLS.input, /^(h-|p[xy]?-|border|bg-|focus-visible:ring-2|text-base$)/)} ${CLS.valuesInput}" /></div></form>`;

const VALUE_SETS: Record<string, string[]> = {
  one: ['Oslo'],
  several: ['Oslo', 'Rotterdam', 'Lyon', 'Gdansk', 'Bergen', 'Antwerp'],
  long: ['Oslo', 'Llanfairpwllgwyngyll', 'Lyon'],
};

/**
 * The wizard's own texts, read out of each shipped catalogue: a language added
 * to the directory is measured without a change here.
 */
const LOCALE_DIR = 'packages/i18n/src/locales';
const LOCALES = readdirSync(path.join(REPO_ROOT, LOCALE_DIR))
  .map((f) => f.replace(/\.ts$/, ''))
  .filter((f) => !['index', 'registry', 'rtl'].includes(f));
type WizardText = { cancel: string; counter: string; back: string; next: string; submit: string };
const wizardText = (locale: string, step: number, of: number): WizardText => {
  const catalogue = `${LOCALE_DIR}/${locale}.ts`;
  const pack = read(catalogue);
  const text = (group: string, key: string) => {
    const block = pack.match(new RegExp(`^  ${group}: \\{\\n([\\s\\S]*?)^  \\},`, 'm'))?.[1] ?? '';
    const found = block.match(new RegExp(`^    ${key}: (["'])(.+)\\1,`, 'm'));
    if (!found) throw new Error(`${catalogue}: no text for ${group}.${key}`);
    return found[2];
  };
  return {
    cancel: text('common', 'cancel'),
    counter: text('form', 'stepOf').replace('{{current}}', String(step)).replace('{{total}}', String(of)),
    back: text('wizard', 'back'),
    next: text('common', 'next'),
    submit: text('form', 'create'),
  };
};

/** The wizard form's step bar, on a middle step and on the last one. */
const wizardBar = (last: boolean, text = wizardText('en', last ? 3 : 2, 3), gutter = 16) => {
  const icon = (cls: string) => `<svg class="${cls}" viewBox="0 0 24 24"></svg>`;
  const button = (id: string, own: string, content: string) => `<button id="${id}" type="button" class="${CLS.buttonBase} h-10 px-4 py-2 ${own}">${content}</button>`;
  return `<form style="padding:0 ${gutter}px"><div class="${CLS.wizardBar}"><div>${button('Cancel', CLS.wizardCancel, text.cancel)}</div>` +
    `<div class="${CLS.wizardSteps}"><span id="counter" class="${CLS.wizardCounter}">${text.counter}</span><div class="${CLS.wizardMoves}">` +
    button('Back', CLS.wizardBack, icon(CLS.wizardBackIcon) + text.back) +
    `${last ? button('Create', CLS.wizardSubmit, text.submit) : button('Next', CLS.wizardNext, text.next + icon(CLS.wizardNextIcon))}</div></div></div></form>`;
};

/** The texts an author can give the four buttons: one long label, and all of them long. */
const AUTHORED: Record<string, Partial<WizardText>> = {
  'a long Next': { next: 'Continue to the delivery address and contact' },
  'four long texts': {
    cancel: 'Discard this request and go back to the list',
    back: 'Return to the customer and contract details',
    next: 'Continue to the delivery address and contact',
    submit: 'Send the request to the regional office for approval',
  },
};

/** The wizard form's step indicator. */
const stepIndicator = (names: string[]) =>
  `<ol class="${CLS.stepList}">` +
  names.map((label, i) => {
    const more = i < names.length - 1;
    return `<li class="${CLS.step} ${more ? CLS.stepBeforeAnother : ''}">` +
      `<button type="button" class="${CLS.stepButton}"><span data-part="circle ${i + 1}" class="${CLS.stepCircle}">${i + 1}</span>` +
      `<span data-part="label ${i + 1}" class="${CLS.stepLabel}">${label}</span></button>` +
      `${more ? `<div data-part="line ${i + 1}" class="${CLS.stepLine}"></div>` : ''}</li>`;
  }).join('') +
  '</ol>';

/** The step indicator above the wizard's form, and the step bar under it. */
const STEPS = ['Company', 'Location', 'Labels'];
const wizardFrame = (last: boolean) => `<div style="padding:0 16px">${stepIndicator(STEPS)}</div>${wizardBar(last)}`;

/** Step names an author writes: few and many, short and long, without spaces, and right to left. */
const STEP_NAMES: Record<string, { dir: 'ltr' | 'rtl'; names: string[] }> = {
  'three short': { dir: 'ltr', names: STEPS },
  'two long German': { dir: 'ltr', names: ['Zahlungsbedingungen und Lieferanschrift', 'Datenschutzeinstellungen prüfen'] },
  'seven German': {
    dir: 'ltr',
    names: ['Unternehmensdaten', 'Ansprechpartner', 'Rechnungsanschrift', 'Zahlungsbedingungen', 'Lieferbedingungen', 'Datenschutzeinstellungen', 'Zusammenfassung prüfen'],
  },
  // No spaces: the browser may break these after any character, down to one to a line.
  'seven Chinese': { dir: 'ltr', names: ['公司基本信息', '联系人', '开票地址', '付款条件', '交货条款', '隐私设置', '核对并创建'] },
  'five Japanese': { dir: 'ltr', names: ['会社情報', '担当者', '請求先住所', '支払条件とお届け先', '内容の確認'] },
  'two Arabic': { dir: 'rtl', names: ['بيانات الشركة وعنوان الفوترة', 'المراجعة والإنشاء'] },
  'seven Arabic': {
    dir: 'rtl',
    names: ['بيانات الشركة', 'جهة الاتصال', 'عنوان الفوترة', 'شروط الدفع', 'شروط التسليم', 'إعدادات الخصوصية', 'المراجعة والإنشاء'],
  },
};

/** The longest dates and times the date box writes: 12 hours, 24 hours, and Arabic. */
const LONGEST_DATES: Record<string, string> = {
  en: '12/28/2026, 10:48 PM',
  de: '28.12.2026, 22:48',
  ar: '28\u200f/12\u200f/2026، 10:48 ص',
};

/** One row of the advanced filter; `cells` are the ones after the field and the operator. */
const filterRow = (cells: string) => {
  const select = (id: string, own: string) => `<button id="${id}" type="button" class="${without(CLS.selectTrigger, /^h-10$/)} ${own}"><span>Custom</span></button>`;
  return '<form style="padding:0 16px">' +
    `<div class="${CLS.filterRow}"><div class="${CLS.filterGrid}">` +
    `<div class="${CLS.filterFieldCell}">${select('field', CLS.filterChoice)}</div>` +
    `<div class="${CLS.filterCell}">${select('operator', CLS.filterChoice)}</div>${cells}</div>` +
    `<button id="remove" type="button" class="${CLS.buttonBase} ${CLS.filterRemove}">x</button></div></form>`;
};
const filterInput = (id: string, own: string, value: string) =>
  `<input id="${id}" class="${without(CLS.input, /^(h-10|text-base|md:text-sm)$/)} ${own}" value="${value}" />`;
const FILTER_ROWS = {
  date: (value: string) => filterRow(
    `<div class="${CLS.filterCell}"><button id="choice" type="button" class="${without(CLS.selectTrigger, /^h-10$/)} ${CLS.filterChoice}"><span>Custom</span></button></div>` +
    `<div class="${CLS.filterDateCell}"><div class="relative">${filterInput('date', `${CLS.height} ${CLS.dateBox} ${CLS.filterDate}`, value)}</div></div>`,
  ),
  numbers: () => filterRow(
    `<div class="${CLS.filterCell.replace(/max-sm:col-span-\d+/, '')} ${CLS.filterPairCell}"><div class="flex items-center gap-1.5">` +
    `${filterInput('from', CLS.filterNumber, '1000')}<span class="shrink-0">-</span>${filterInput('to', CLS.filterNumber, '2500000')}</div></div>`,
  ),
  options: () => filterRow(`<div class="${CLS.filterCell}"><label id="option" class="${CLS.filterOption}"><span>Negotiation</span></label></div>`),
  record: () => filterRow(
    `<div class="${CLS.filterCell}"><div class="relative flex w-full"><button id="record" type="button" class="${CLS.filterRecord}"><span class="truncate">Northwind Trading</span>` +
    '<span class="flex items-center gap-1 shrink-0"><span class="w-3.5"></span><svg id="arrow" class="h-3.5 w-3.5" viewBox="0 0 24 24"></svg></span></button>' +
    `<button id="clear" type="button" class="${CLS.filterRecordClear}"><svg class="h-3.5 w-3.5" viewBox="0 0 24 24"></svg></button></div></div>`,
  ),
};

/** A filter row's controls, and the room each text box has for its text. */
async function measureFilterRow(page: Page, width: number, row: string, dir: 'ltr' | 'rtl' = 'ltr') {
  await page.setViewportSize({ width, height: 812 });
  await page.setContent(`<html dir="${dir}"><style>html,body{margin:0}${css}</style>${row}</html>`, { waitUntil: 'load' });
  return page.evaluate(() => {
    const pen = document.createElement('canvas').getContext('2d')!;
    const clear = document.getElementById('clear');
    const c = clear?.getBoundingClientRect();
    // `x` runs from the icon's end, 2 px past it, over the text before it.
    const rtl = document.documentElement.dir === 'rtl';
    const hit = (x: number, dy: number) =>
      clear!.contains(document.elementFromPoint(rtl ? c!.left - 2 + x : c!.right + 2 - x, c!.top + c!.height / 2 + dy));
    const arrow = document.getElementById('arrow')?.getBoundingClientRect();
    return {
      docScroll: document.documentElement.scrollWidth,
      heights: Object.fromEntries(
        // The clear button is drawn 14 px and takes its tap on an `::after`, see `clearTap`.
        Array.from(document.querySelectorAll('button:not(#clear), input, label')).map((el) => [el.id, el.getBoundingClientRect().height]),
      ),
      boxes: Object.fromEntries(Array.from(document.querySelectorAll('input')).map((el) => {
        const style = getComputedStyle(el);
        pen.font = style.font;
        const [start, end] = [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)];
        return [el.id, { room: el.getBoundingClientRect().width - 2 - start - end, text: pen.measureText(el.value).width }];
      })),
      // One pixel inside the middle of each edge of the 44 px square.
      clearTap: clear ? [hit(1, 0), hit(43, 0), hit(22, -20), hit(22, 20)] : [],
      arrowClears: arrow ? clear!.contains(document.elementFromPoint(arrow.left + arrow.width / 2, arrow.top + arrow.height / 2)) : undefined,
    };
  });
}

let css = '';
test.beforeAll(async () => {
  const twEntry = fileURLToPath(import.meta.resolve('tailwindcss/index.css'));
  const compiler = await compile('@import "tailwindcss";', {
    base: path.dirname(twEntry),
    loadStylesheet: async (id: string, base: string) => {
      const file = id === 'tailwindcss' ? twEntry : path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    },
  });
  css = compiler.build(
    [...Object.values(CLS), 'relative h-3.5 w-3.5 gap-1.5 truncate h-7 w-7 size-(--cell-size) h-10 px-4 py-2 w-full w-32 h-8 w-8 shrink-0 mt-6'].join(' ').split(/\s+/).filter(Boolean),
  );
  if (!css.includes('@media')) throw new Error('Tailwind produced no media queries — `sm:` would be inert.');
});

type Box = { w: number; h: number; right: number };
async function measure(page: Page, width: number) {
  await page.setViewportSize({ width, height: 812 });
  await page.setContent(`<style>html,body{margin:0}${css}</style>${fixture()}`, { waitUntil: 'load' });
  return page.evaluate(() => {
    const box = (sel: string) => {
      const r = document.querySelector(sel)!.getBoundingClientRect();
      return { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100, right: Math.round(r.right) };
    };
    const days = Array.from(document.querySelectorAll('#week button')).map((b) => {
      const r = b.getBoundingClientRect();
      return { w: r.width, h: r.height, right: r.right };
    });
    return {
      input: box('#input'),
      dateTrigger: box('#dateTrigger'),
      browse: box('#browse'),
      calendar: box('#calendar'),
      days,
      docScroll: document.documentElement.scrollWidth,
      added: Object.fromEntries(
        ['upload', 'latitude', 'longitude', 'locate', 'tagInput', 'checkbox', 'switch'].map((id) => [id, box(`#${id}`)]),
      ),
      // The tap area of the two controls whose drawing is smaller than it: the
      // 44 px square at the row's left edge, probed one pixel inside each corner
      // and one pixel outside each edge.
      taps: ['checkbox', 'switch'].map((id) => {
        const el = document.getElementById(id)!;
        const row = el.parentElement!.getBoundingClientRect();
        const hit = (x: number, y: number) => document.elementFromPoint(x, y) === el;
        const [l, t] = [row.left, row.top];
        return {
          id,
          rowHeight: row.height,
          inside: [hit(l + 1, t + 1), hit(l + 43, t + 1), hit(l + 1, t + 43), hit(l + 43, t + 43)],
          outside: [hit(l - 1, t + 22), hit(l + 45, t + 22), hit(l + 22, t - 1), hit(l + 22, t + 45)],
        };
      }),
    };
  }) as Promise<{
    input: Box; dateTrigger: Box; browse: Box; calendar: Box; days: Box[]; docScroll: number;
    added: Record<string, Box>;
    taps: { id: string; rowHeight: number; inside: boolean[]; outside: boolean[] }[];
  }>;
}

/** A form, hit-tested: every point is asked of the page, so an area another control covers does not count. */
async function measureForm(page: Page, width: number, form: string, controls: string[], dir: 'ltr' | 'rtl' = 'ltr') {
  await page.setViewportSize({ width, height: 812 });
  await page.setContent(`<html dir="${dir}"><style>html,body{margin:0}${css}</style>${form}</html>`, { waitUntil: 'load' });
  return page.evaluate((ids) => {
    const hit = (el: Element, x: number, y: number) => document.elementFromPoint(x, y) === el;
    const corners = (el: Element, l: number, t: number, w: number, h: number) =>
      [hit(el, l + 1, t + 1), hit(el, l + w - 1, t + 1), hit(el, l + 1, t + h - 1), hit(el, l + w - 1, t + h - 1)];
    // A control's own box, probed at the middle of each edge: its corners are
    // rounded, and a point outside the curve is not on the control.
    const own = (el: Element) => {
      const r = el.getBoundingClientRect();
      const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
      return { id: el.id, w: r.width, h: r.height, left: r.left, right: r.right, top: r.top, textOverflow: el.scrollHeight - el.clientHeight, edges: [hit(el, r.left + 1, cy), hit(el, r.right - 1, cy), hit(el, cx, r.top + 1), hit(el, cx, r.bottom - 1)] };
    };
    return {
      docScroll: document.documentElement.scrollWidth,
      boxOverflow: document.querySelector('form > div')!.scrollWidth - document.querySelector('form > div')!.clientWidth,
      boxHeight: document.querySelector('form > div')!.getBoundingClientRect().height,
      // The 44 px square centred on each remove button: probed one pixel inside
      // each corner, and one pixel outside each edge.
      removes: Array.from(document.querySelectorAll('[data-tag] > button')).map((el) => {
        const r = el.getBoundingClientRect();
        const tag = el.parentElement!.getBoundingClientRect();
        const [l, t] = [r.left + r.width / 2 - 22, r.top + r.height / 2 - 22];
        const rtl = document.documentElement.dir === 'rtl';
        const range = document.createRange();
        range.selectNodeContents(el.previousSibling!);
        const text = range.getBoundingClientRect();
        return {
          name: el.getAttribute('aria-label')!,
          drawn: [Math.round(r.width * 10) / 10, r.height],
          tagHeight: tag.height,
          inside: corners(el, l, t, 44, 44),
          outside: [hit(el, l - 1, t + 22), hit(el, l + 45, t + 22), hit(el, l + 22, t - 1), hit(el, l + 22, t + 45)],
          label: hit(el.parentElement!, rtl ? tag.right - 12 : tag.left + 12, tag.top + tag.height / 2),
          // Read from the side the page starts on: the text's distance from the
          // tag's edge, and the button's from the opposite edge.
          textGap: Math.round((rtl ? tag.right - text.right : text.left - tag.left) * 10) / 10,
          buttonGap: Math.round((rtl ? r.left - tag.left : tag.right - r.right) * 10) / 10,
        };
      }),
      controls: ids.map((id) => own(document.getElementById(id)!)),
    };
  }, controls);
}

const measureTagForm = (page: Page, width: number, tags: string[], dir: 'ltr' | 'rtl' = 'ltr') =>
  measureForm(page, width, tagForm(tags), ['draft', 'cancel', 'reset', 'submit'], dir);

test.describe('form field controls at phone width (objectstack#29072)', () => {
  for (const width of [375, 390]) {
    test(`every control is at least 44 px at ${width}px, and the calendar fits the form`, async ({ page }) => {
      const r = await measure(page, width);
      expect(r.input.h, 'text input height').toBeGreaterThanOrEqual(44);
      expect(r.dateTrigger.h, 'date-picker button height').toBeGreaterThanOrEqual(44);
      expect(r.dateTrigger.w, 'date-picker button width').toBeGreaterThanOrEqual(44);
      expect(r.browse.h, 'browse-all button height').toBeGreaterThanOrEqual(44);
      expect(r.browse.w, 'browse-all button width').toBeGreaterThanOrEqual(44);
      for (const d of r.days) {
        expect(d.w, 'calendar day width').toBeGreaterThanOrEqual(44);
        expect(d.h, 'calendar day height').toBeGreaterThanOrEqual(44);
      }
      // A week of 44 px days plus the calendar's padding stays inside the form
      // column: no horizontal page scroll.
      expect(r.calendar.right, 'calendar ends past the form column').toBeLessThanOrEqual(width - 16);
      expect(r.docScroll, 'the page scrolls sideways').toBeLessThanOrEqual(width);
    });

    test(`the location, image and tag controls are 44 px at ${width}px, and the checkbox and switch take a 44 px tap (objectstack#42817)`, async ({ page }) => {
      const r = await measure(page, width);
      for (const id of ['upload', 'latitude', 'longitude', 'locate', 'tagInput']) {
        expect(r.added[id].h, `${id} height`).toBeGreaterThanOrEqual(44);
        expect(r.added[id].w, `${id} width`).toBeGreaterThanOrEqual(44);
      }
      // Drawn as before; only what answers a tap is larger.
      expect([r.added.checkbox.w, r.added.checkbox.h]).toEqual([16, 16]);
      expect([r.added.switch.w, r.added.switch.h]).toEqual([44, 24]);
      for (const tap of r.taps) {
        expect(tap.rowHeight, `the ${tap.id} row does not hold its tap area`).toBeGreaterThanOrEqual(44);
        expect(tap.inside, `${tap.id}: a corner of the 44 px square does not hit it`).toEqual([true, true, true, true]);
        expect(tap.outside, `${tap.id}: the tap area reaches past its row`).toEqual([false, false, false, false]);
      }
    });
  }

  for (const width of [375, 390]) {
    for (const [name, tags] of Object.entries(TAG_SETS)) {
      test(`${name}: a tag's remove button and the form's own buttons take a 44 px tap at ${width}px (objectstack#42965)`, async ({ page }) => {
        const r = await measureTagForm(page, width, tags);
        expect(r.removes.map((x) => x.name)).toEqual(tags.map((t) => `Remove ${t}`));
        for (const x of r.removes) {
          expect(x.inside, `${x.name}: a corner of the 44 px square does not hit it`).toEqual([true, true, true, true]);
          expect(x.outside, `${x.name}: the tap area reaches past its 44 px`).toEqual([false, false, false, false]);
          expect(x.label, `${x.name}: the tap area covers the tag's own text`).toBe(true);
          expect({ text: x.textGap, button: x.buttonGap }, `${x.name}: px from the text and from the button to the tag's edge`).toEqual({ text: 11, button: 1 });
        }
        for (const c of r.controls) {
          expect(c.h, `${c.id} height`).toBeGreaterThanOrEqual(44);
          expect(c.w, `${c.id} width`).toBeGreaterThanOrEqual(44);
          expect(c.edges, `${c.id}: another control covers an edge of it`).toEqual([true, true, true, true]);
        }
        // A tag longer than the line wraps; it does not push its button off the screen.
        expect(r.docScroll, 'the page scrolls sideways').toBeLessThanOrEqual(width);
        if (name === 'one') expect(r.boxHeight, 'one line of tags is as tall as before').toBe(46);
      });
    }
  }

  // The console sets `dir="rtl"` on the page for Arabic. The tag then mirrors:
  // its text keeps the padding on the right, and its button reaches the left edge.
  test('in a right-to-left page a tag mirrors and its remove button keeps its 44 px tap (objectstack#42965)', async ({ page }) => {
    for (const [name, tags] of Object.entries(TAG_SETS)) {
      const r = await measureTagForm(page, 390, tags, 'rtl');
      expect(r.removes.map((x) => x.name)).toEqual(tags.map((t) => `Remove ${t}`));
      for (const x of r.removes) {
        const at = `${name}, ${x.name}`;
        expect.soft({ text: x.textGap, button: x.buttonGap }, `${at}: px from the text and from the button to the tag's edge`).toEqual({ text: 11, button: 1 });
        expect.soft(x.inside, `${at}: a corner of the 44 px square does not hit it`).toEqual([true, true, true, true]);
        expect.soft(x.outside, `${at}: the tap area reaches past its 44 px`).toEqual([false, false, false, false]);
        expect.soft(x.label, `${at}: the tap area covers the tag's own text`).toBe(true);
      }
      expect.soft(r.docScroll, `${name}: the page scrolls sideways`).toBeLessThanOrEqual(390);
    }
  });

  test('from sm up a tag and the form\'s own buttons keep their sizes (objectstack#42965)', async ({ page }) => {
    const r = await measureTagForm(page, 1280, TAG_SETS.several);
    expect(r.boxHeight).toBe(42);
    for (const x of r.removes) {
      expect(x.tagHeight, x.name).toBe(22);
      expect(x.drawn[1], x.name).toBe(16);
      expect(x.drawn[0], x.name).toBeLessThan(12);
      // No tap area beyond the drawing.
      expect(x.inside, x.name).toEqual([false, false, false, false]);
    }
    expect(Object.fromEntries(r.controls.map((c) => [c.id, c.h]))).toEqual({ draft: 28, cancel: 40, reset: 40, submit: 40 });
  });

  for (const dir of ['ltr', 'rtl'] as const) {
    test(`the filter builder's list of values: each remove button takes a 44 px tap and the input is 44 px high, ${dir} (objectstack#42965)`, async ({ page }) => {
      for (const width of [375, 390]) {
        // In a filter row the box is half of the row, about 130 px of a phone.
        for (const [name, values, box] of [...Object.entries(VALUE_SETS), ['long in a filter row', VALUE_SETS.long, '130px'] as const]) {
          const r = await measureForm(page, width, valueList(values, box), ['draft'], dir);
          expect(r.removes.map((x) => x.name)).toEqual(values.map((v) => `Remove ${v}`));
          for (const x of r.removes) {
            const at = `${name} at ${width}px, ${x.name}`;
            expect.soft(x.inside, `${at}: a corner of the 44 px square does not hit it`).toEqual([true, true, true, true]);
            expect.soft(x.outside, `${at}: the tap area reaches past its 44 px`).toEqual([false, false, false, false]);
            expect.soft({ text: x.textGap, button: x.buttonGap }, `${at}: px from the text and from the button to the value's edge`).toEqual({ text: 11, button: 1 });
          }
          expect.soft(r.boxOverflow, `${name} at ${width}px: a value sticks out of the box`).toBeLessThanOrEqual(0);
          expect.soft(r.controls[0].h, `${name} at ${width}px: input height`).toBeGreaterThanOrEqual(44);
          expect.soft(r.controls[0].edges, `${name} at ${width}px: another control covers an edge of the input`).toEqual([true, true, true, true]);
          expect.soft(r.docScroll, `${name} at ${width}px: the page scrolls sideways`).toBeLessThanOrEqual(width);
        }
      }
    });

    test(`the wizard form's step buttons are 44 px high, ${dir} (objectstack#42965)`, async ({ page }) => {
      for (const width of [375, 390]) {
        for (const last of [false, true]) {
          const r = await measureForm(page, width, wizardBar(last), ['Cancel', 'Back', last ? 'Create' : 'Next'], dir);
          for (const c of r.controls) {
            expect.soft(c.h, `${c.id} height at ${width}px`).toBeGreaterThanOrEqual(44);
            expect.soft(c.w, `${c.id} width at ${width}px`).toBeGreaterThanOrEqual(44);
            expect.soft(c.edges, `${c.id} at ${width}px: another control covers an edge of it`).toEqual([true, true, true, true]);
          }
          expect.soft(r.docScroll, `the page scrolls sideways at ${width}px`).toBeLessThanOrEqual(width);
        }
      }
    });
  }

  // A page's gutter plus a card's padding and border: 33 px a side.
  const GUTTER = 33;
  for (const width of [375, 390]) {
    test(`each wizard step button stays inside the form at ${width}px, in every language and with long texts (objectstack#43658)`, async ({ page }) => {
      const cases = [
        ...LOCALES.map((locale) => [locale, locale, {}] as const),
        ...Object.entries(AUTHORED).map(([name, own]) => [name, 'en', own] as const),
      ];
      for (const [name, locale, own] of cases) {
        for (const last of [false, true]) {
          for (const dir of name === 'ar' ? ['rtl'] as const : name in AUTHORED ? ['ltr', 'rtl'] as const : ['ltr'] as const) {
            const text = { ...wizardText(locale, last ? 3 : 2, 3), ...own };
            const r = await measureForm(page, width, wizardBar(last, text, GUTTER), ['Cancel', 'Back', last ? 'Create' : 'Next', 'counter'], dir);
            const at = `${name}, ${dir}, ${last ? 'last' : 'middle'} step at ${width}px`;
            const [cancel, back, go, counter] = r.controls;
            for (const c of [cancel, back, go]) {
              expect.soft(c.left, `${at}: ${c.id} starts before the form`).toBeGreaterThanOrEqual(GUTTER - 0.5);
              expect.soft(c.right, `${at}: ${c.id} ends past the form`).toBeLessThanOrEqual(width - GUTTER + 0.5);
              expect.soft(c.h, `${at}: ${c.id} height`).toBeGreaterThanOrEqual(44);
              expect.soft(c.textOverflow, `${at}: the text of ${c.id} is taller than its button`).toBeLessThanOrEqual(0);
              expect.soft(c.edges, `${at}: another control covers an edge of ${c.id}`).toEqual([true, true, true, true]);
            }
            // The button that moves the form on stays at the end of the row, and in
            // every shipped language Back stays beside it.
            if (!(name in AUTHORED)) expect.soft(back.top, `${at}: Back is on another line than ${go.id}`).toBe(go.top);
            expect.soft(dir === 'rtl' ? go.left - GUTTER : width - GUTTER - go.right, `${at}: px from ${go.id} to the form's end`).toBeCloseTo(0, 0);
            expect.soft(counter.top + counter.h, `${at}: the step counter is not above the buttons`).toBeLessThanOrEqual(cancel.top);
            expect.soft(r.docScroll, `${at}: the page scrolls sideways`).toBeLessThanOrEqual(width);
          }
        }
      }
    });
  }

  for (const width of [390, 1280]) {
    test(`right to left the wizard form's steps, lines and arrows are the mirror of left to right at ${width}px (objectstack#43838)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const draw = async (dir: 'ltr' | 'rtl', last: boolean) => {
        await page.setContent(`<html dir="${dir}"><style>html,body{margin:0}${css}</style>${wizardFrame(last)}</html>`, { waitUntil: 'load' });
        return page.evaluate(() => Object.fromEntries(
          Array.from(document.querySelectorAll('[data-part], #counter, #Cancel, #Back, #Next, #Create, svg')).map((el) => {
            const r = el.getBoundingClientRect();
            const name = el.getAttribute('data-part') ?? (el.id || `arrow in ${el.parentElement!.id}`);
            return [name, { left: r.left, right: r.right, shown: r.width > 0, turned: getComputedStyle(el).rotate === '180deg' }];
          }),
        ));
      };
      for (const last of [false, true]) {
        const ltr = await draw('ltr', last);
        const rtl = await draw('rtl', last);
        for (const [name, a] of Object.entries(ltr)) {
          const at = `${name}, ${last ? 'last' : 'middle'} step at ${width}px`;
          expect.soft(rtl[name].shown, at).toBe(a.shown);
          if (!a.shown) continue;
          expect.soft(rtl[name].left, `${at}: its left edge is not the mirror of the right edge`).toBeCloseTo(width - a.right, 0);
          expect.soft(rtl[name].right, `${at}: its right edge is not the mirror of the left edge`).toBeCloseTo(width - a.left, 0);
          expect.soft([a.turned, rtl[name].turned], `${at}: turned around, left to right and right to left`).toEqual([false, name.startsWith('arrow')]);
        }
        // Left to right, what the mirror is taken of: each line reaches the next circle.
        for (const i of [1, 2]) {
          expect.soft(ltr[`line ${i}`].left, `line ${i} starts inside circle ${i}`).toBeGreaterThanOrEqual(ltr[`circle ${i}`].right);
          expect.soft(ltr[`line ${i}`].right, `line ${i} stops short of circle ${i + 1}`).toBeGreaterThanOrEqual(ltr[`circle ${i + 1}`].left);
        }
      }
    });
  }

  // The form's own width, from a dialog at 640 px to a page. The names show from 640 px up.
  for (const [viewport, form] of [[640, 464], [640, 608], [1280, 720], [1280, 1240]]) {
    test(`from sm up no line of the wizard form's step indicator meets a step's name, form ${form}px wide (objectstack#43887)`, async ({ page }) => {
      await page.setViewportSize({ width: viewport, height: 812 });
      for (const [kind, { dir, names }] of Object.entries(STEP_NAMES)) {
        await page.setContent(`<html dir="${dir}"><style>html,body{margin:0}${css}</style><div id="form" style="width:${form}px">${stepIndicator(names)}</div></html>`, { waitUntil: 'load' });
        const { frame, parts } = await page.evaluate(() => {
          const f = document.getElementById('form')!.getBoundingClientRect();
          const found = Object.fromEntries(Array.from(document.querySelectorAll('[data-part]')).map((el) => {
            const r = el.getBoundingClientRect();
            return [el.getAttribute('data-part')!, {
              left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
              middle: r.top + r.height / 2, inside: r.left >= f.left - 0.5 && r.right <= f.right + 0.5,
            }];
          }));
          return { frame: { left: f.left, right: f.right }, parts: found };
        });
        for (const [name, part] of Object.entries(parts)) {
          expect.soft(part.inside, `${kind}: ${name} leaves the form`).toBe(true);
          if (name.startsWith('circle')) expect.soft([part.width, part.height], `${kind}: ${name}`).toEqual([32, 32]);
          // A name without a space has one line, 20 px high.
          if (name.startsWith('label') && !names[Number(name.slice(6)) - 1].includes(' ')) expect.soft(part.height, `${kind}: ${name} is broken inside a word`).toBe(20);
        }
        for (let i = 1; i < names.length; i += 1) {
          const line = parts[`line ${i}`];
          expect.soft(line.width, `${kind}: line ${i} is too short to see`).toBeGreaterThanOrEqual(16);
          for (const [name, part] of Object.entries(parts)) {
            if (name.startsWith('line')) continue;
            const apart = line.right <= part.left + 0.5 || line.left >= part.right - 0.5 || line.bottom <= part.top || line.top >= part.bottom;
            expect.soft(apart, `${kind}: line ${i} runs through ${name}`).toBe(true);
          }
          const [from, to] = [parts[`circle ${i}`], parts[`circle ${i + 1}`]];
          expect.soft(Math.abs(line.middle - from.middle), `${kind}: line ${i} is not level with circle ${i}`).toBeLessThanOrEqual(1);
          // It reaches the next circle, or the end of the row when that step starts the next row.
          const sameRow = Math.abs(to.middle - from.middle) <= 1;
          const end = dir === 'ltr' ? (sameRow ? to.left : frame.right) : (sameRow ? to.right : frame.left);
          expect.soft(dir === 'ltr' ? line.right : line.left, `${kind}: line ${i} stops short of step ${i + 1}`).toBeCloseTo(end, 0);
        }
      }
    });
  }

  test('a row of the advanced filter: a date and time can be read, and every control is 44 px high (objectstack#43707, #43709)', async ({ page }) => {
    for (const width of [375, 390]) {
      for (const [locale, value] of Object.entries(LONGEST_DATES)) {
        const r = await measureFilterRow(page, width, FILTER_ROWS.date(value), locale === 'ar' ? 'rtl' : 'ltr');
        expect.soft(r.boxes.date.room, `${locale} at ${width}px: room for the date and time`).toBeGreaterThanOrEqual(r.boxes.date.text);
        expect.soft(r.docScroll, `${locale} at ${width}px: the page scrolls sideways`).toBeLessThanOrEqual(width);
      }
      const numbers = await measureFilterRow(page, width, FILTER_ROWS.numbers());
      for (const [id, box] of Object.entries(numbers.boxes)) {
        expect.soft(box.room, `number ${id} at ${width}px: room for its text`).toBeGreaterThanOrEqual(box.text);
      }
      for (const [name, row] of Object.entries(FILTER_ROWS)) {
        const r = await measureFilterRow(page, width, row(LONGEST_DATES.en));
        for (const [id, height] of Object.entries(r.heights)) {
          expect.soft(height, `${name} row at ${width}px: ${id}`).toBeGreaterThanOrEqual(44);
        }
      }
      for (const dir of ['ltr', 'rtl'] as const) {
        const r = await measureFilterRow(page, width, FILTER_ROWS.record(), dir);
        expect.soft(r.clearTap, `the icon that clears a record at ${width}px, ${dir}`).toEqual([true, true, true, true]);
        expect.soft(r.arrowClears, `the arrow beside it clears the record at ${width}px, ${dir}`).toBe(false);
      }
    }
  });

  test('from sm up a row of the advanced filter keeps its heights, and its date box still fits a date and time (objectstack#43707, #43709)', async ({ page }) => {
    // 640 px is the first width of `sm`; the advanced filter opens in a panel about that wide.
    for (const width of [640, 1280]) {
      const date = await measureFilterRow(page, width, FILTER_ROWS.date(LONGEST_DATES.en));
      expect(date.heights).toEqual({ field: 36, operator: 36, choice: 36, date: 36, remove: 36 });
      expect(date.boxes.date.room).toBeGreaterThanOrEqual(date.boxes.date.text);
      expect((await measureFilterRow(page, width, FILTER_ROWS.options())).heights.option).toBe(28);
      const record = await measureFilterRow(page, width, FILTER_ROWS.record());
      expect(record.heights.record).toBe(36);
      // No tap area beyond the drawing.
      expect(record.clearTap).toEqual([false, false, false, false]);
    }
  });

  test('from sm up the list of values and the step buttons keep their sizes (objectstack#42965)', async ({ page }) => {
    const list = await measureForm(page, 1280, valueList(VALUE_SETS.several), ['draft']);
    expect(list.boxHeight).toBe(42);
    for (const x of list.removes) {
      expect({ tag: x.tagHeight, drawn: x.drawn, inside: x.inside }, x.name).toEqual({ tag: 22, drawn: [12, 12], inside: [false, false, false, false] });
    }
    expect(list.controls[0].h).toBe(28);
    for (const last of [false, true]) {
      const bar = await measureForm(page, 1280, wizardBar(last), ['Cancel', 'Back', last ? 'Create' : 'Next']);
      expect(bar.controls.map((c) => c.h)).toEqual([40, 40, 40]);
    }
    // At the first width of `sm` the row is one line, in the longest language too.
    const row = await measureForm(page, 640, wizardBar(false, wizardText('de', 2, 3), GUTTER), ['Cancel', 'Back', 'Next']);
    expect({ row: row.boxHeight, buttons: row.controls.map((c) => c.h) }).toEqual({ row: 57, buttons: [40, 40, 40] });
  });

  test('from sm up the primitives keep their own heights', async ({ page }) => {
    const r = await measure(page, 1024);
    expect(r.input.h).toBe(40);
    expect(r.dateTrigger.h).toBe(28);
    expect(r.browse.h).toBe(40);
    for (const d of r.days) expect(d.h).toBe(32);
    const sizes = Object.fromEntries(Object.entries(r.added).map(([id, b]) => [id, b.h]));
    expect(sizes).toEqual({ upload: 40, latitude: 40, longitude: 40, locate: 32, tagInput: 28, checkbox: 16, switch: 24 });
    expect(r.added.locate.w).toBe(32);
    // No tap area beyond the drawing: the row is the control's own height.
    expect(r.taps.map((t) => t.rowHeight)).toEqual([16, 24]);
  });
});
