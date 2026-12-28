// @vitest-environment happy-dom
// The desktop grid: items placed in cells, draggable and resizable in Edit mode only, the
// "W × H" badge while moving, one commit with the whole layout on drop (FR-03.2, FR-03.3).
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { setupDom } from '../../test/render.tsx';
import { CanvasGrid, useGridGestures } from './CanvasGrid.tsx';
import { gridDims } from './grid.ts';

setupDom();

const items = [
  { i: 'a', x: 0, y: 0, w: 4, h: 2 },
  { i: 'b', x: 6, y: 0, w: 2, h: 2 },
];

function grid(editing: boolean, onCommit = vi.fn()) {
  render(
    <CanvasGrid
      dims={gridDims(1200, 12, 64)}
      items={items}
      editing={editing}
      onCommit={onCommit}
      renderItem={(id) => (
        <div data-testid={`item-${id}`}>
          <span className="dp-drag-handle" data-testid={`handle-${id}`} />
        </div>
      )}
    />,
  );
  return onCommit;
}

/** The react-grid-layout item box around a rendered pane. */
function gridItem(id: string): HTMLElement {
  const box = screen.getByTestId(`item-${id}`).parentElement;
  if (box === null) throw new Error(`no grid item for ${id}`);
  return box;
}

describe('CanvasGrid', () => {
  it('positions items by cells over the dotted background', () => {
    grid(false);
    const box = gridItem('b');
    expect(box.style.width).toBe('200px');
    expect(box.style.height).toBe('128px');
    expect(box.style.transform.replace(/\s/g, '')).toBe('translate(600px,0px)');
    expect(screen.getByTestId('canvas-grid').style.backgroundSize).toBe('100px 64px');
  });

  it('drag handles exist only in Edit mode (react-grid-layout marks the items draggable)', () => {
    grid(true);
    const box = gridItem('a');
    expect(box.className).toContain('react-draggable');
    expect(box.className).not.toContain('react-resizable-hide');
    expect(box.querySelector('.react-resizable-handle-se')).not.toBeNull();
  });

  it('TC-LY-021 the chosen pane is marked, has a handle on every side and corner, and its tools float over it (OQ-132)', () => {
    const onChoose = vi.fn();
    const onPaneKey = vi.fn();
    const draw = (chosenId: string | undefined, editing = true) => (
      <CanvasGrid
        dims={gridDims(1200, 12, 64)}
        items={[
          { i: 'a', x: 0, y: 0, w: 4, h: 2 },
          { i: 'b', x: 8, y: 3, w: 4, h: 2 },
        ]}
        editing={editing}
        onCommit={vi.fn()}
        chosenId={chosenId}
        onChoose={onChoose}
        onPaneKey={onPaneKey}
        toolbar={<div role="toolbar">tools</div>}
        renderItem={(id) => (
          <div data-testid={`item-${id}`} data-instance={id}>
            <button type="button" className="dp-drag-handle" data-testid={`handle-${id}`} />
            <button type="button" data-testid={`inside-${id}`} />
          </div>
        )}
      />
    );
    const { rerender } = render(draw(undefined));
    expect(screen.queryByRole('toolbar')).toBeNull();
    for (const side of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'])
      expect(gridItem('a').querySelector(`.react-resizable-handle-${side}`), side).not.toBeNull();
    expect(gridItem('a').className).not.toContain('dp-chosen');

    // At the top of the canvas there is no room above: the tools go under the pane, at its left.
    rerender(draw('a'));
    expect(gridItem('a').className).toContain('dp-chosen');
    expect(gridItem('b').className).not.toContain('dp-chosen');
    const under = screen.getByRole('toolbar').parentElement;
    expect([under?.style.top, under?.style.left, under?.style.right]).toEqual(['132px', '6px', '']);
    // Lower down they sit above it; in the right half they end at the pane's right edge.
    rerender(draw('b'));
    const above = screen.getByRole('toolbar').parentElement;
    expect([above?.style.top, above?.style.left, above?.style.right]).toEqual(['144px', '', '6px']);

    // A key on a pane's handle is the pane's; one on a control inside the pane is not.
    fireEvent.keyDown(screen.getByTestId('handle-b'), { key: 'ArrowRight', shiftKey: true });
    expect(onPaneKey).toHaveBeenCalledExactlyOnceWith('b', { do: 'resize', dw: 1, dh: 0 });
    fireEvent.keyDown(screen.getByTestId('inside-b'), { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByTestId('handle-b'), { key: 'Enter' });
    expect(onPaneKey).toHaveBeenCalledTimes(1);
    // A press on a pane or on the tools keeps it; one on the dots lets go.
    fireEvent.pointerDown(screen.getByTestId('handle-a'));
    fireEvent.pointerDown(screen.getByRole('toolbar'));
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByTestId('canvas-grid'));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(undefined);

    // Viewing: no tools, whatever was chosen.
    rerender(draw('b', false));
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(gridItem('b').className).not.toContain('dp-chosen');
  });

  it('View mode: items are neither draggable nor resizable', () => {
    grid(false);
    const box = gridItem('a');
    expect(box.className).not.toContain('react-draggable');
    // The resize handle stays in the DOM; react-grid-layout hides it with this class.
    expect(box.className).toContain('react-resizable-hide');
  });
});

// Pointer-driven drags need real layout (TC-E2E-008, T-18); the gesture logic is tested here.
describe('useGridGestures', () => {
  const at = (x: number, y: number) => ({ i: 'a', x, y, w: 4, h: 2 });

  it('shows the target cells while moving and commits the whole layout once on drop', () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() => useGridGestures(onCommit));
    expect([result.current.badge, result.current.moving]).toEqual([null, false]);
    act(() => {
      result.current.track([], at(0, 0), at(1, 0), at(2, 1));
    });
    expect(result.current.badge).toEqual(at(2, 1));
    expect(result.current.moving).toBe(true);
    act(() => {
      result.current.track([], at(0, 0), at(3, 3), null);
    });
    expect(result.current.badge).toEqual(at(3, 3));
    act(() => {
      result.current.stop([
        { ...at(2, 1), moved: true, static: false },
        { i: 'b', x: 6, y: 0, w: 2, h: 2 },
      ]);
    });
    expect([result.current.badge, result.current.moving]).toEqual([null, false]);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith([
      at(2, 1),
      { i: 'b', x: 6, y: 0, w: 2, h: 2 },
    ]);
  });
});
