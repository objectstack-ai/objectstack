import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DashboardRenderer } from '../DashboardRenderer';
import { WidgetResizeHandle } from '../designAffordances';
import type { DashboardComponentSchema } from '@object-ui/types';

// Mock SchemaRenderer to avoid pulling in the full renderer tree.
// Forwards className and includes an interactive child to simulate real chart content.
vi.mock('@object-ui/react', async (importOriginal) => {
  const React = await import('react');
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    SchemaRenderer: ({ schema, className }: { schema: any; className?: string }) => (
      <div data-testid="schema-renderer" className={className}>
        <button data-testid={`interactive-child-${schema?.type ?? 'unknown'}`}>
          {schema?.type ?? 'unknown'}
        </button>
      </div>
    ),
    SchemaRendererContext: React.createContext(null),
  };
});

// No dashboard-root `title`: retired (objectui#7509), so inert here, and it
// compiled only through `BaseSchema`'s index signature (objectui#11348).
const DASHBOARD_WITH_WIDGETS: DashboardComponentSchema = {
  type: 'dashboard',
  columns: 2,
  widgets: [
    { id: 'w1', title: 'Revenue', type: 'metric' },
    { id: 'w2', title: 'Sales Chart', type: 'bar' },
    { id: 'w3', title: 'Orders Table', type: 'table' },
  ],
};

// Re-enabled 2026-08-03 (#2835 scope check). This suite was `describe.skip`'d
// since 2026-05-01 as `TODO(#ci-hang)`: it hung in `vitest run`, and the hang
// was attributed to a transitive dependency rather than this file or
// DashboardRenderer.tsx. On today's dependency tree it passes standalone
// (24/24 in ~8s); the re-enabling PR's own sharded Test jobs are the
// full-suite gate. If the hang comes back, the failure signature is the Test
// job hitting its `timeout-minutes` with this file mid-run — re-skip with a
// pointer here and bisect the dep change that brought it back.
describe('DashboardRenderer design mode', () => {
  describe('Widget selection', () => {
    it('should render widget test IDs in design mode', () => {
      const onWidgetClick = vi.fn();
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={onWidgetClick}
        />,
      );

      expect(screen.getByTestId('dashboard-preview-widget-w1')).toBeInTheDocument();
      expect(screen.getByTestId('dashboard-preview-widget-w2')).toBeInTheDocument();
      expect(screen.getByTestId('dashboard-preview-widget-w3')).toBeInTheDocument();
    });

    it('should not render widget test IDs when not in design mode', () => {
      render(<DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} />);

      expect(screen.queryByTestId('dashboard-preview-widget-w1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('dashboard-preview-widget-w2')).not.toBeInTheDocument();
    });

    it('should call onWidgetClick when a widget is clicked', () => {
      const onWidgetClick = vi.fn();
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={onWidgetClick}
        />,
      );

      fireEvent.click(screen.getByTestId('dashboard-preview-widget-w1'));
      expect(onWidgetClick).toHaveBeenCalledWith('w1');
    });

    it('should set aria-selected on the selected widget', () => {
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId="w2"
          onWidgetClick={vi.fn()}
        />,
      );

      expect(screen.getByTestId('dashboard-preview-widget-w2')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('dashboard-preview-widget-w1')).toHaveAttribute('aria-selected', 'false');
    });

    it('should apply selection styling classes on selected widget', () => {
      const { container } = render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId="w1"
          onWidgetClick={vi.fn()}
        />,
      );

      const selectedWidget = screen.getByTestId('dashboard-preview-widget-w1');
      expect(selectedWidget.className).toContain('ring-2');
      expect(selectedWidget.className).toContain('ring-primary');
    });

    it('should have role="button" on widgets in design mode', () => {
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={vi.fn()}
        />,
      );

      expect(screen.getByTestId('dashboard-preview-widget-w1')).toHaveAttribute('role', 'button');
    });

    it('should have tabIndex=0 for keyboard accessibility in design mode', () => {
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={vi.fn()}
        />,
      );

      expect(screen.getByTestId('dashboard-preview-widget-w1')).toHaveAttribute('tabindex', '0');
    });

    it('should have aria-label on widgets in design mode', () => {
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={vi.fn()}
        />,
      );

      expect(screen.getByTestId('dashboard-preview-widget-w1')).toHaveAttribute(
        'aria-label',
        'Widget: Revenue',
      );
    });
  });

  describe('Click deselection', () => {
    it('should call onWidgetClick(null) when clicking background', () => {
      const onWidgetClick = vi.fn();
      const { container } = render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId="w1"
          onWidgetClick={onWidgetClick}
        />,
      );

      // Click on the outer grid container (background)
      const gridContainer = container.firstElementChild as HTMLElement;
      fireEvent.click(gridContainer);
      expect(onWidgetClick).toHaveBeenCalledWith(null);
    });
  });

  describe('Keyboard navigation', () => {
    it('should select next widget with ArrowRight', () => {
      const onWidgetClick = vi.fn();
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId="w1"
          onWidgetClick={onWidgetClick}
        />,
      );

      fireEvent.keyDown(screen.getByTestId('dashboard-preview-widget-w1'), { key: 'ArrowRight' });
      expect(onWidgetClick).toHaveBeenCalledWith('w2');
    });

    it('should select previous widget with ArrowLeft', () => {
      const onWidgetClick = vi.fn();
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId="w2"
          onWidgetClick={onWidgetClick}
        />,
      );

      fireEvent.keyDown(screen.getByTestId('dashboard-preview-widget-w2'), { key: 'ArrowLeft' });
      expect(onWidgetClick).toHaveBeenCalledWith('w1');
    });

    it('should deselect with Escape', () => {
      const onWidgetClick = vi.fn();
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId="w1"
          onWidgetClick={onWidgetClick}
        />,
      );

      fireEvent.keyDown(screen.getByTestId('dashboard-preview-widget-w1'), { key: 'Escape' });
      expect(onWidgetClick).toHaveBeenCalledWith(null);
    });

    it('should select with Enter key', () => {
      const onWidgetClick = vi.fn();
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={onWidgetClick}
        />,
      );

      fireEvent.keyDown(screen.getByTestId('dashboard-preview-widget-w2'), { key: 'Enter' });
      expect(onWidgetClick).toHaveBeenCalledWith('w2');
    });

    it('should select with Space key', () => {
      const onWidgetClick = vi.fn();
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={onWidgetClick}
        />,
      );

      fireEvent.keyDown(screen.getByTestId('dashboard-preview-widget-w1'), { key: ' ' });
      expect(onWidgetClick).toHaveBeenCalledWith('w1');
    });
  });

  describe('Content pointer-events in design mode', () => {
    it('should apply pointer-events-none to widget content in design mode', () => {
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={vi.fn()}
        />,
      );

      // Card widget (bar chart) — content wrapper should have pointer-events-none
      const barWidget = screen.getByTestId('dashboard-preview-widget-w2');
      const contentWrapper = barWidget.querySelector('.pointer-events-none');
      expect(contentWrapper).toBeInTheDocument();
    });

    it('should apply pointer-events-none to self-contained (metric) widget content', () => {
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={vi.fn()}
        />,
      );

      // Metric widget — SchemaRenderer receives pointer-events-none className
      const metricWidget = screen.getByTestId('dashboard-preview-widget-w1');
      const contentWrapper = metricWidget.querySelector('.pointer-events-none');
      expect(contentWrapper).toBeInTheDocument();
    });

    it('should NOT apply pointer-events-none when not in design mode', () => {
      const { container } = render(<DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} />);

      // No design-mode content wrapper should have pointer-events-none class.
      // Empty-value cell placeholders use pointer-events-none for accessibility
      // (so they don't intercept row clicks); they are unrelated to design mode.
      expect(container.querySelector('.pointer-events-none:not([data-slot="empty-value"])')).not.toBeInTheDocument();
    });

    it('should still call onWidgetClick when clicking on Card-based widget content area', () => {
      const onWidgetClick = vi.fn();
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={onWidgetClick}
        />,
      );

      // Click on the bar chart widget (Card-based)
      fireEvent.click(screen.getByTestId('dashboard-preview-widget-w2'));
      expect(onWidgetClick).toHaveBeenCalledWith('w2');
    });

    it('should still call onWidgetClick when clicking on table widget', () => {
      const onWidgetClick = vi.fn();
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={onWidgetClick}
        />,
      );

      // Click on the table widget (Card-based)
      fireEvent.click(screen.getByTestId('dashboard-preview-widget-w3'));
      expect(onWidgetClick).toHaveBeenCalledWith('w3');
    });
  });

  describe('Click-capture overlay in design mode', () => {
    it('should render a click-capture overlay on Card-based widgets in design mode', () => {
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={vi.fn()}
        />,
      );

      // Card widget (bar chart) — should have an absolute overlay div
      const barWidget = screen.getByTestId('dashboard-preview-widget-w2');
      const overlay = barWidget.querySelector('[data-testid="widget-click-overlay"]');
      expect(overlay).toBeInTheDocument();
      expect(overlay?.className).toContain('absolute');
      expect(overlay?.className).toContain('inset-0');
      expect(overlay?.className).toContain('z-10');
    });

    it('should render a click-capture overlay on self-contained widgets in design mode', () => {
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={vi.fn()}
        />,
      );

      // Metric widget — should have an absolute overlay div
      const metricWidget = screen.getByTestId('dashboard-preview-widget-w1');
      const overlay = metricWidget.querySelector('[data-testid="widget-click-overlay"]');
      expect(overlay).toBeInTheDocument();
      expect(overlay?.className).toContain('absolute');
      expect(overlay?.className).toContain('inset-0');
      expect(overlay?.className).toContain('z-10');
    });

    it('should NOT render overlays when not in design mode', () => {
      const { container } = render(<DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} />);

      expect(container.querySelector('[data-testid="widget-click-overlay"]')).not.toBeInTheDocument();
    });

    it('should apply relative positioning to widget container in design mode', () => {
      render(
        <DashboardRenderer
          schema={DASHBOARD_WITH_WIDGETS}
          designMode
          selectedWidgetId={null}
          onWidgetClick={vi.fn()}
        />,
      );

      // Card widget should have relative for overlay positioning
      const barWidget = screen.getByTestId('dashboard-preview-widget-w2');
      expect(barWidget.className).toContain('relative');

      // Metric widget should have relative for overlay positioning
      const metricWidget = screen.getByTestId('dashboard-preview-widget-w1');
      expect(metricWidget.className).toContain('relative');
    });
  });

  describe('Non-design mode behavior', () => {
    it('should not add design mode attributes when designMode is off', () => {
      const { container } = render(<DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} />);

      // No widget should have data-widget-id
      expect(container.querySelector('[data-widget-id]')).not.toBeInTheDocument();
      // No widget should have role=button
      expect(container.querySelector('[role="button"]')).not.toBeInTheDocument();
    });
  });
});

/**
 * objectstack#36372 — the in-page edit state's two renderer affordances: the
 * corner handle that resizes a card by whole grid tracks, and the filter
 * bar's "Add filter". Both are design mode's only, and only when the host
 * hands their handler.
 */
describe('DashboardRenderer design mode — resize and add filter (objectstack#36372)', () => {
  it('draws a corner handle on every card when the host takes resizes', () => {
    render(
      <DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} designMode onWidgetClick={vi.fn()} onWidgetResize={vi.fn()} />,
    );
    expect(screen.getAllByTestId('dashboard-widget-resize-handle')).toHaveLength(3);
  });

  it('draws no handle without a resize handler, nor outside design mode', () => {
    const { unmount } = render(<DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} designMode onWidgetClick={vi.fn()} />);
    expect(screen.queryByTestId('dashboard-widget-resize-handle')).not.toBeInTheDocument();
    unmount();
    render(<DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} onWidgetResize={vi.fn()} />);
    expect(screen.queryByTestId('dashboard-widget-resize-handle')).not.toBeInTheDocument();
  });

  it('the handle grows and shrinks the card by one track from the keyboard, within the columns, without selecting it', () => {
    const onWidgetResize = vi.fn();
    const onWidgetClick = vi.fn();
    const schema: DashboardComponentSchema = {
      ...DASHBOARD_WITH_WIDGETS,
      widgets: [{ id: 'w1', title: 'Revenue', type: 'bar', layout: { x: 0, y: 0, w: 1, h: 2 } } as any],
    };
    render(<DashboardRenderer schema={schema} designMode onWidgetClick={onWidgetClick} onWidgetResize={onWidgetResize} />);
    const handle = screen.getByTestId('dashboard-widget-resize-handle');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(onWidgetResize).toHaveBeenLastCalledWith('w1', { w: 2, h: 2 });
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(onWidgetResize).toHaveBeenLastCalledWith('w1', { w: 1, h: 1 });
    fireEvent.click(handle);
    expect(onWidgetClick).not.toHaveBeenCalled();
  });

  describe('in a right-to-left page (objectstack#44676)', () => {
    beforeEach(() => document.documentElement.setAttribute('dir', 'rtl'));
    afterEach(() => document.documentElement.removeAttribute('dir'));

    it('ArrowLeft selects the next widget, ArrowRight the previous one', () => {
      const onWidgetClick = vi.fn();
      render(<DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} designMode selectedWidgetId="w2" onWidgetClick={onWidgetClick} />);
      fireEvent.keyDown(screen.getByTestId('dashboard-preview-widget-w2'), { key: 'ArrowLeft' });
      expect(onWidgetClick).toHaveBeenLastCalledWith('w3');
      fireEvent.keyDown(screen.getByTestId('dashboard-preview-widget-w2'), { key: 'ArrowRight' });
      expect(onWidgetClick).toHaveBeenLastCalledWith('w1');
    });

    it('the handle grows the card to the left, by key and by pointer', () => {
      const onResize = vi.fn();
      const box = { left: 400, right: 800, width: 400, top: 0, bottom: 200, height: 200, x: 400, y: 0, toJSON: () => ({}) };
      const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(box as DOMRect);
      render(<div><WidgetResizeHandle span={{ w: 4, h: 2 }} maxColumns={12} gapPx={0} label="Resize" onResize={onResize} /></div>);
      const handle = screen.getByTestId('dashboard-widget-resize-handle');
      fireEvent.keyDown(handle, { key: 'ArrowLeft' });
      expect(onResize).toHaveBeenLastCalledWith({ w: 5, h: 2 });
      fireEvent.keyDown(handle, { key: 'ArrowRight' });
      expect(onResize).toHaveBeenLastCalledWith({ w: 3, h: 2 });
      fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 400, clientY: 200 });
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 200, clientY: 200 });
      expect(onResize).toHaveBeenLastCalledWith({ w: 6, h: 2 });
      rect.mockRestore();
    });
  });

  it('draws the filter bar with "Add filter" in design mode, even before any filter exists', () => {
    const onAddFilter = vi.fn();
    render(<DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} designMode onWidgetClick={vi.fn()} onAddFilter={onAddFilter} />);
    fireEvent.click(screen.getByTestId('dashboard-filter-add'));
    expect(onAddFilter).toHaveBeenCalledTimes(1);
  });

  it('draws no "Add filter" outside design mode', () => {
    render(<DashboardRenderer schema={DASHBOARD_WITH_WIDGETS} onAddFilter={vi.fn()} />);
    expect(screen.queryByTestId('dashboard-filter-add')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-filter-bar')).not.toBeInTheDocument();
  });
});
