// @vitest-environment happy-dom
// OQ-116, screen 21: a missing page and a page that failed say what happened in plain words and
// offer a way on.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ErrorPage from './error.tsx';
import NotFound from './not-found.tsx';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('TC-SET-002 a missing page and a page that failed', () => {
  it('a missing page says so and leads to the canvases', () => {
    render(<NotFound />);
    expect(screen.getByRole('heading', { name: 'We can’t find that page' })).toBeTruthy();
    expect(screen.getByText('It doesn’t exist, or it belongs to someone else.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to your canvases' }).getAttribute('href')).toBe(
      '/',
    );
  });

  it('a page that failed says nothing was lost, tries again, and offers the way home and to support', async () => {
    const reset = vi.fn();
    render(<ErrorPage error={new Error('boom: internal detail')} reset={reset} />);
    const alert = screen.getByRole('alert');
    expect(screen.getByRole('heading', { name: 'This page didn’t load' })).toBeTruthy();
    expect(alert.textContent).toContain('Nothing was lost.');
    // The error's own text is never shown.
    expect(alert.textContent).not.toContain('boom');
    expect(screen.getByRole('link', { name: 'support@dotpane.com' }).getAttribute('href')).toBe(
      'mailto:support@dotpane.com',
    );
    expect(screen.getByRole('link', { name: 'Go home' }).getAttribute('href')).toBe('/');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
