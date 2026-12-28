// @vitest-environment happy-dom
// TC-RT-036: the app's "Open this link?" dialog for dash.openLink (FR-06.5, SEC-24).
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { setupDom } from '../../test/render.tsx';
import { OPEN_LINK_DELAY_MS, OpenLinkDialog } from './PaneFrame.tsx';

setupDom();

const request = {
  url: 'https://news.ycombinator.com/item?id=1',
  host: 'news.ycombinator.com',
  decide: () => undefined,
};

describe('TC-RT-036 Open this link?', () => {
  it('says which pane asks and where the link goes; Open is a real link with no opener', async () => {
    const onDone = vi.fn();
    render(<OpenLinkDialog pane="Hacker News" request={request} onDone={onDone} />);
    const dialog = screen.getByRole('dialog', { name: 'Open this link?' });
    expect(dialog.textContent).toContain(
      'The pane “Hacker News” wants to open a page on news.ycombinator.com, in a new tab.',
    );
    expect(dialog.textContent).toContain('https://news.ycombinator.com/item?id=1');
    const open = screen.getByRole('link', { name: 'Open news.ycombinator.com' });
    expect(open.getAttribute('href')).toBe('https://news.ycombinator.com/item?id=1');
    expect(open.getAttribute('target')).toBe('_blank');
    expect(open.getAttribute('rel')).toBe('noopener noreferrer');
    open.addEventListener('click', (e) => {
      e.preventDefault(); // happy-dom can't open tabs
    });
    // LR-58: a click the moment the dialog shows (a double-click's second) does nothing.
    expect(open.getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(open);
    expect(onDone).not.toHaveBeenCalled();
    await waitFor(
      () => {
        expect(open.getAttribute('aria-disabled')).toBe('false');
      },
      { timeout: OPEN_LINK_DELAY_MS + 1000 },
    );
    await userEvent.click(open);
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(true);
    });
  });

  it('Cancel and Escape answer false; nothing shows without a request', async () => {
    const onDone = vi.fn();
    const { rerender } = render(
      <OpenLinkDialog pane="Hacker News" request={request} onDone={onDone} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onDone).toHaveBeenLastCalledWith(false);
    await userEvent.keyboard('{Escape}');
    expect(onDone).toHaveBeenLastCalledWith(false);
    rerender(<OpenLinkDialog pane="Hacker News" request={null} onDone={onDone} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
