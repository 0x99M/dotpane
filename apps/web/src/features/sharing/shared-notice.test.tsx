// @vitest-environment happy-dom
// LR-34: a shared canvas says whose it is and can be reported.
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { REPORT_ADDRESS, reportHref, SharedNotice } from './SharedNotice.tsx';

setupDom();

describe('TC-SH-022 the shared-canvas notice (LR-34)', () => {
  it('says it is a user’s, warns about keys, and reports the page’s own address', async () => {
    stubApi({});
    window.history.replaceState(null, '', '/v/abc123');
    renderApp(<SharedNotice />);
    expect(screen.getByText(/Made by a Dotpane user, not by Dotpane\./)).toBeTruthy();
    expect(screen.getByText(/Never type a password or key/)).toBeTruthy();
    const link = await screen.findByRole('link', { name: 'Report it' });
    await new Promise((r) => setTimeout(r, 0));
    expect(link.getAttribute('href')).toBe(reportHref(window.location.href));
    const href = reportHref('https://app.dotpane.com/v/abc123');
    expect(href.startsWith(`mailto:${REPORT_ADDRESS}?subject=`)).toBe(true);
    expect(decodeURIComponent(href)).toContain('https://app.dotpane.com/v/abc123');
  });
});
