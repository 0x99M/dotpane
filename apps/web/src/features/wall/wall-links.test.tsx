// @vitest-environment happy-dom
// TC-WL-035 (SEC-35): a pane on the public canvas asks to open a link and is refused without a
// dialog. Anywhere else the same request shows the app's "Open this link?" (TC-RT-036).
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RuntimeProvider } from '../../components/RuntimeContext.tsx';
import { setupDom } from '../../test/render.tsx';
import { PaneFrame } from '../panes/PaneFrame.tsx';
import { createWallHostApi } from './wall-host.ts';

type Listener = (payload: never) => void;
const frames: { listeners: Map<string, Listener> }[] = [];

vi.mock('@dotpane/frame-host', async (original) => {
  class FakeFrameHost {
    listeners = new Map<string, Listener>();
    iframe = null;
    constructor() {
      frames.push(this);
    }
    mount() {
      return undefined;
    }
    on(event: string, listener: Listener) {
      this.listeners.set(event, listener);
      return () => undefined;
    }
    setProps() {
      return undefined;
    }
    resize() {
      return undefined;
    }
    destroy() {
      return undefined;
    }
  }
  return { ...(await original<Record<string, unknown>>()), FrameHost: FakeFrameHost };
});

setupDom();

function mount(links: 'ask' | 'never') {
  frames.length = 0;
  render(
    <RuntimeProvider
      value={{ runtimeUrl: 'https://dotpane-usercontent.com/runtime/v1/b/frame.html' }}
    >
      <PaneFrame
        title="Promo"
        context={{ type: 'instance', instanceId: '01930000-0000-7000-8000-00000000000a' }}
        code={{ html: '<p>hi</p>', css: '', js: '' }}
        props={{}}
        size={{ cols: 4, rows: 2, width: 452, height: 220 }}
        minRefreshSeconds={15}
        network={[]}
        pictures="declared"
        console="canvas"
        interactive
        hostApi={createWallHostApi()}
        links={links}
      />
    </RuntimeProvider>,
  );
  const ask = frames[0]?.listeners.get('link') as
    | ((request: { url: string; host: string; decide: (opened: boolean) => void }) => void)
    | undefined;
  if (ask === undefined) throw new Error('the frame was not mounted');
  return ask;
}

describe('TC-WL-035 a public pane can’t open a link (SEC-35)', () => {
  it('TC-WL-035 the request is answered no at once, and nothing is shown', () => {
    const decide = vi.fn();
    mount('never')({ url: 'https://evil.example/x', host: 'evil.example', decide });
    expect(decide).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('TC-WL-035 a pane anywhere else is asked about as before', async () => {
    const decide = vi.fn();
    mount('ask')({ url: 'https://example.org/x', host: 'example.org', decide });
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Open this link?' })).toBeTruthy();
    });
    expect(decide).not.toHaveBeenCalled();
  });
});
