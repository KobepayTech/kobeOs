import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DrawApp from './index';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('does not erase its canvas or crash when the desktop temporarily gives it a zero-size layout', () => {
  let width = 0;
  let height = 0;
  let resized: () => void = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resized = callback; }
    observe() {}
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height);
  const read = vi.fn((_x: number, _y: number, w: number, h: number) => {
    if (!w || !h) throw new DOMException('The source height or width is 0', 'IndexSizeError');
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  });
  const paint = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(), getImageData: read, putImageData: paint,
  } as unknown as CanvasRenderingContext2D);
  const { container } = render(<DrawApp />);
  const canvas = container.querySelector('canvas')!;
  expect(canvas.height).toBeGreaterThan(0);
  width = 420; height = 240;
  act(resized);
  expect([canvas.width, canvas.height]).toEqual([420, 240]);
  const paints = paint.mock.calls.length;
  width = 0; height = 0;
  act(resized);
  expect([canvas.width, canvas.height]).toEqual([420, 240]);
  expect(paint.mock.calls.length).toBe(paints);
  expect(read.mock.calls.every(call => call[2] > 0 && call[3] > 0)).toBe(true);
});
