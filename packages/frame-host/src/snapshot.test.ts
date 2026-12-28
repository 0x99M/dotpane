// TC-RT-051 (FR-16.2, SEC-09): FrameHost.snapshot asks the frame for its picture and accepts only
// the reply to its own request, in time, as a PNG within the size and pixel caps.
import { FRAME, type HostToFrame } from '@dotpane/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SnapshotError } from './frame-host.ts';
import { pngSize } from './validate/png.ts';
import { Page, StubApi } from './testing.ts';

let page: Page;
afterEach(async () => {
  vi.useRealTimers();
  await page.close();
});

/** A PNG header (signature + IHDR) of the given size, padded to `bytes`. */
function png(width: number, height: number, bytes = 64, type = 'image/png'): Blob {
  const data = new Uint8Array(bytes);
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(data.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new Blob([data], { type });
}

async function readyFrame() {
  const mounted = page.mount({}, new StubApi());
  mounted.load();
  await mounted.frame.waitFor((m) => m.type === 'boot');
  await mounted.frame.ready();
  return mounted;
}

type SnapshotRequest = Extract<HostToFrame, { type: 'snapshot' }>;
const isRequest = (m: HostToFrame): m is SnapshotRequest => m.type === 'snapshot';

describe('FrameHost.snapshot', () => {
  it('TC-RT-051 sends the request and resolves with the frame’s PNG', async () => {
    page = new Page();
    const { host, frame } = await readyFrame();
    const picture = host.snapshot({ scale: 2.4, hidePrivate: true });
    const request = (await frame.waitFor(isRequest)) as SnapshotRequest;
    expect(request).toEqual({ type: 'snapshot', id: request.id, scale: 2, hidePrivate: true });
    const image = png(600, 400);
    frame.send({ type: 'snapshot', id: request.id, ok: true, image });
    const result = await picture;
    expect(result.size).toBe(image.size);
  });

  it('TC-RT-051 one request at a time; a refusal or a wrong reply rejects', async () => {
    page = new Page();
    const { host, frame } = await readyFrame();
    const first = host.snapshot({ scale: 1, hidePrivate: false });
    await expect(host.snapshot({ scale: 1, hidePrivate: false })).rejects.toMatchObject({
      reason: 'busy',
    });
    const request = (await frame.waitFor(isRequest)) as SnapshotRequest;
    frame.send({ type: 'snapshot', id: request.id + 1, ok: true, image: png(10, 10) }); // ignored
    frame.send({ type: 'snapshot', id: request.id, ok: false });
    await expect(first).rejects.toMatchObject({ reason: 'refused' });
  });

  it.each([
    ['not a PNG type', () => png(10, 10, 64, 'image/svg+xml')],
    ['not a PNG header', () => new Blob(['<svg/>'.padEnd(64, ' ')], { type: 'image/png' })],
    ['too many pixels', () => png(FRAME.snapshotMaxSide + 1, 10)],
    ['too large', () => png(10, 10, FRAME.snapshotMaxBytes + 1)],
  ])('TC-RT-051 refuses a picture that is %s', async (_name, make) => {
    page = new Page();
    const { host, frame } = await readyFrame();
    const picture = host.snapshot({ scale: 1, hidePrivate: true });
    const request = (await frame.waitFor(isRequest)) as SnapshotRequest;
    frame.send({ type: 'snapshot', id: request.id, ok: true, image: make() });
    await expect(picture).rejects.toMatchObject({ reason: 'invalid' });
  });

  it('TC-RT-051 a reply that is not a Blob is an invalid message', async () => {
    page = new Page();
    const { host, frame } = await readyFrame();
    const picture = host.snapshot({ scale: 1, hidePrivate: true });
    const request = (await frame.waitFor(isRequest)) as SnapshotRequest;
    frame.send({ type: 'snapshot', id: request.id, ok: true, image: 'data:image/png;base64,AA' });
    // The schema refuses it, so the request is still waiting; destroying the frame ends it.
    host.destroy();
    await expect(picture).rejects.toMatchObject({ reason: 'stopped' });
  });

  it('TC-RT-051 times out, and refuses before the frame is ready', async () => {
    page = new Page();
    const mounted = page.mount({}, new StubApi());
    await expect(mounted.host.snapshot({ scale: 1, hidePrivate: true })).rejects.toBeInstanceOf(
      SnapshotError,
    );
    mounted.load();
    await mounted.frame.waitFor((m) => m.type === 'boot');
    await mounted.frame.ready();
    vi.useFakeTimers();
    const picture = mounted.host.snapshot({ scale: 1, hidePrivate: true });
    vi.advanceTimersByTime(FRAME.snapshotTimeoutMs);
    await expect(picture).rejects.toMatchObject({ reason: 'timeout' });
  });

  it('TC-RT-051 reads a PNG header and nothing else', () => {
    const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
    return Promise.all([
      bytes(png(1200, 675)).then((b) => {
        expect(pngSize(b)).toEqual({ width: 1200, height: 675 });
      }),
      bytes(png(0, 5)).then((b) => {
        expect(pngSize(b)).toBeUndefined();
      }),
      // A PNG signature whose first chunk is not IHDR.
      bytes(png(10, 10)).then((b) => {
        b[12] = 0x78;
        expect(pngSize(b)).toBeUndefined();
      }),
    ]).then(() => {
      expect(pngSize(new Uint8Array(10))).toBeUndefined();
    });
  });
});
