// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46552 — the report builder's reader filters: what the author
 * picks is the report's `userFilters`, the builder offers only the dimensions
 * its host hands it, and a change of data source says that it removed them.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ReportSchema } from '@objectstack/spec/ui';
import { ReportBuilder, type ReportBuilderProps } from '../builder/ReportBuilder';
import {
  pickChartType,
  pickGrouping,
  pickMeasure,
  readerFilterNames,
  setReaderFilters,
  type ReportBuilderMembers,
  type ReportDraft,
} from '../builder/reportBuilderModel';

const MEMBERS: ReportBuilderMembers = {
  measures: [{ name: 'quantity', label: 'Quantity', aggregate: 'sum' }, { name: 'lines', label: 'Lines', aggregate: 'count' }],
  dimensions: [
    { name: 'product', label: 'Product', type: 'lookup' },
    { name: 'category', label: 'Category', type: 'lookup' },
    { name: 'kind', label: 'Kind', type: 'select' },
  ],
};
const POINTS_TO_RECORDS = MEMBERS.dimensions.slice(0, 2);

const REPORT: ReportDraft = {
  name: 'quantity_by_product',
  label: 'Quantity by product',
  type: 'summary',
  dataset: 'invoice_lines',
  rows: ['product'],
  values: ['quantity'],
  chart: { type: 'bar', xAxis: 'product', yAxis: 'quantity' },
};

const box = (value = '') => ({ value, onChange: () => {} });

function Harness({ initial = REPORT, ...props }: { initial?: ReportDraft } & Partial<ReportBuilderProps>) {
  const [report, setReport] = React.useState<ReportDraft>(initial);
  return (
    <>
      <ReportBuilder
        report={report}
        onChange={setReport}
        name={box(String(report.label ?? ''))}
        description={box()}
        datasets={[{ name: 'invoice_lines', label: 'Invoice lines' }, { name: 'orders', label: 'Orders' }]}
        members={report.dataset ? MEMBERS : undefined}
        readerFilterDimensions={POINTS_TO_RECORDS}
        onDiscard={() => setReport(initial)}
        dirty={report !== initial}
        {...props}
      />
      <pre data-testid="report-json">{JSON.stringify(report)}</pre>
    </>
  );
}

const current = () => JSON.parse(screen.getByTestId('report-json').textContent ?? '{}');
const open = (testId: string) => fireEvent.keyDown(screen.getByTestId(testId), { key: 'Enter' });
/** The live region under the data source picker: always there, empty until something was removed. */
const cleared = () => screen.getByTestId('report-builder-reader-filters-cleared');
const addFilter = (name: string) => {
  open('report-builder-reader-filter-add');
  fireEvent.click(screen.getByTestId(`report-builder-reader-filter-option-${name}`));
};
const pickSource = (name: string) => {
  open('report-builder-source-trigger');
  fireEvent.click(screen.getByTestId(`report-builder-source-option-${name}`));
};

afterEach(cleanup);

describe('the report builder\'s reader filters (objectstack#46552)', () => {
  it('offers what the host hands it and nothing else, and gives the report its first filter', () => {
    render(<Harness />);
    open('report-builder-reader-filter-add');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Product', 'Category']);
    fireEvent.click(screen.getByTestId('report-builder-reader-filter-option-category'));
    expect(current().userFilters).toEqual({ dimensions: ['category'] });
    expect(screen.getByTestId('report-builder-reader-filter-category')).toHaveTextContent('Category');
    expect(ReportSchema.safeParse(current()).success).toBe(true);
  });

  it('adds after the ones named, stops offering them, and offers no picker once all are named', () => {
    render(<Harness initial={{ ...REPORT, userFilters: { dimensions: ['category'] } }} />);
    open('report-builder-reader-filter-add');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Product']);
    fireEvent.click(screen.getByTestId('report-builder-reader-filter-option-product'));
    expect(current().userFilters).toEqual({ dimensions: ['category', 'product'] });
    expect(screen.queryByTestId('report-builder-reader-filter-add')).toBeNull();
  });

  it('removes one by its name, and the last one removes the key', () => {
    render(<Harness initial={{ ...REPORT, userFilters: { dimensions: ['category', 'gone'] } }} />);
    // A name the dataset no longer declares is listed too, so that it can go.
    fireEvent.click(screen.getByRole('button', { name: 'Remove this filter gone' }));
    expect(current().userFilters).toEqual({ dimensions: ['category'] });
    fireEvent.click(screen.getByRole('button', { name: 'Remove this filter Category' }));
    expect(current()).not.toHaveProperty('userFilters');
  });

  it('another data source removes them and says so under its picker, until one is picked again', () => {
    render(<Harness initial={{ ...REPORT, userFilters: { dimensions: ['category'] } }} />);
    expect(cleared()).toBeEmptyDOMElement();
    pickSource('orders');
    expect(current().dataset).toBe('orders');
    expect(current()).not.toHaveProperty('userFilters');
    const said = within(screen.getByTestId('report-builder-source')).getByRole('status');
    expect(said).toHaveTextContent('The reader filters were removed, because they belonged to the previous data source.');
    // Going back does not bring them back, so the line stays.
    pickSource('invoice_lines');
    expect(cleared()).toHaveTextContent('were removed');
    addFilter('product');
    expect(cleared()).toBeEmptyDOMElement();
    // Taken off by hand: that was the author, not the data source.
    fireEvent.click(screen.getByTestId('report-builder-reader-filter-product-remove'));
    expect(current()).not.toHaveProperty('userFilters');
    expect(cleared()).toBeEmptyDOMElement();
  });

  it('says nothing where nothing was lost, and Discard takes the line back with the change', () => {
    render(<Harness />);
    pickSource('orders');
    expect(cleared()).toBeEmptyDOMElement();
    cleanup();

    render(<Harness initial={{ ...REPORT, userFilters: { dimensions: ['category'] } }} />);
    pickSource('orders');
    fireEvent.click(screen.getByTestId('report-builder-discard'));
    expect(current().userFilters).toEqual({ dimensions: ['category'] });
    expect(cleared()).toBeEmptyDOMElement();
    // Taken off by hand after the Discard: nothing was removed for the author.
    fireEvent.click(screen.getByTestId('report-builder-reader-filter-category-remove'));
    expect(cleared()).toBeEmptyDOMElement();
  });

  it('is drawn only where a data source is bound and the host offers dimensions for it', () => {
    render(<Harness initial={{ name: '', label: '' }} />);
    expect(screen.queryByTestId('report-builder-reader-filters')).toBeNull();
    cleanup();
    render(<Harness readerFilterDimensions={undefined} />);
    expect(screen.queryByTestId('report-builder-reader-filters')).toBeNull();
  });

  it('keeps the focus in the section when the focused control goes away', () => {
    render(<Harness initial={{ ...REPORT, userFilters: { dimensions: ['category', 'gone', 'product'] } }} />);
    const remove = (name: string) => screen.getByTestId(`report-builder-reader-filter-${name}-remove`);
    fireEvent.click(remove('gone'));
    expect(remove('product')).toHaveFocus();
    fireEvent.click(remove('product'));
    expect(screen.getByTestId('report-builder-reader-filter-add')).toHaveFocus();
    // The last dimension on offer: the picker goes. The new row has the focus and not its
    // button, which the Enter that picked would press as well.
    addFilter('product');
    expect(screen.queryByTestId('report-builder-reader-filter-add')).toBeNull();
    expect(screen.getByTestId('report-builder-reader-filter-product')).toHaveFocus();
  });

  it('waits with the picker while the host is judging the dimensions', () => {
    render(<Harness readerFilterDimensions={MEMBERS.dimensions} readerFilterDimensionsLoading />);
    expect(screen.getByTestId('report-builder-reader-filter-add')).toBeDisabled();
  });

  it('says why there is nothing to add, but not while the dataset is being read or could not be', () => {
    const none = 'This data source has no grouping that points to records, so there is nothing to filter by.';
    render(<Harness />);
    expect(screen.getByTestId('report-builder-reader-filters-hint')).not.toHaveTextContent(none);
    cleanup();
    render(<Harness readerFilterDimensions={[]} initial={{ ...REPORT, userFilters: { dimensions: ['gone'] } }} />);
    expect(screen.getByTestId('report-builder-reader-filters-hint')).not.toHaveTextContent(none);
    cleanup();
    render(<Harness readerFilterDimensions={[]} />);
    expect(screen.getByTestId('report-builder-reader-filters-hint')).toHaveTextContent(none);
    expect(screen.queryByTestId('report-builder-reader-filter-add')).toBeNull();
    cleanup();
    render(<Harness readerFilterDimensions={[]} members={undefined} membersLoading />);
    expect(screen.getByTestId('report-builder-reader-filters-hint')).not.toHaveTextContent(none);
    expect(screen.getByTestId('report-builder-reader-filter-add')).toBeDisabled();
    cleanup();
    render(<Harness readerFilterDimensions={[]} catalogError="Could not read the data source" />);
    expect(screen.getByTestId('report-builder-reader-filters-hint')).not.toHaveTextContent(none);
  });
});

describe('the reader filters in the model (objectstack#46552)', () => {
  it('reads the names, and nothing from a key of another shape', () => {
    expect(readerFilterNames({ userFilters: { dimensions: ['a', 'b', 'a', '', 3] } })).toEqual(['a', 'b']);
    expect(readerFilterNames({ userFilters: { dimensions: 'a' } })).toEqual([]);
    expect(readerFilterNames({ userFilters: null })).toEqual([]);
    expect(readerFilterNames({})).toEqual([]);
  });

  it('keeps what else the key holds, and every other setting keeps the key', () => {
    const report = setReaderFilters({ ...REPORT, userFilters: { dimensions: ['product'], later: true } }, ['category']);
    expect(report.userFilters).toEqual({ dimensions: ['category'], later: true });
    for (const next of [
      pickMeasure(report, 'lines', MEMBERS),
      pickGrouping(report, 'category', '', MEMBERS),
      pickChartType(report, 'table', MEMBERS),
    ]) expect(next.userFilters).toEqual(report.userFilters);
  });
});
