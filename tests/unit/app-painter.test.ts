/**
 * The rescue painter's two decisions that are not DOM: what counts as a picture
 * the child should be shown, and what a session that cannot answer does to us.
 */
import { describe, expect, it } from 'vitest';
import { AppPainter, frameMean, type PainterFrame } from '../../src/runtime/app-painter';

function flat(width: number, height: number, value: number): PainterFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

describe('frameMean', () => {
  it('calls a black frame nothing to show', () => {
    expect(frameMean(flat(320, 200, 0))).toBe(0);
  });

  it('calls the guest\'s own picture a picture', () => {
    // The wedge measured in docs/adr/0028's addendum: the emulator's buffer at 88 of 255.
    expect(frameMean(flat(320, 200, 88))).toBeGreaterThan(8);
    expect(frameMean(flat(320, 200, 255))).toBeCloseTo(255, 0);
  });
});

describe('AppPainter.pump', () => {
  it('says "nothing yet" when the emulator has no picture for it', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const painter = new AppPainter({ screenshot: async () => flat(320, 200, 0) }, host);
    expect(await painter.pump()).toBe(false);
    expect(painter.painted).toBe(0);
    painter.stop();
    host.remove();
  });

  it('does not throw, and paints nothing, when the emulator is not answering', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const painter = new AppPainter({
      screenshot: async () => {
        throw new Error('No frame received');
      },
    }, host);
    expect(await painter.pump()).toBe(false);
    expect(await painter.start()).toBe(false);
    expect(host.querySelector('canvas')).toBeNull();
    painter.stop();
    host.remove();
  });

  it('is safe to stop twice, and to stop before anything was painted', () => {
    const host = document.createElement('div');
    const painter = new AppPainter({ screenshot: async () => flat(2, 2, 200) }, host);
    painter.stop();
    expect(() => painter.stop()).not.toThrow();
    expect(painter.painted).toBe(0);
  });
});
