// TC-LD-003 (TEST-PLAN §3.19, NFR-02, OQ-21): a canvas with 20 `load-pane` instances is
// interactive within 3 s (median of 5 cold runs): from navigation start until every frame has sent
// `ready` and the Edit toggle responds.
import { addSession, expect, newUser, test, testEvents } from '../support/fixtures.ts';

test('TC-LD-003 canvas time to interactive ≤ 3 s (median of 5 cold runs)', async ({
  browser,
  request,
}, testInfo) => {
  const user = await newUser(request, 'ld003');
  const canvas = await user.app.canvas('Load', { columns: 12 });
  const pane = await user.app.pane('load-pane');
  for (let i = 0; i < 20; i++)
    await user.app.place(canvas.id, pane.id, {
      x: (i % 6) * 2,
      y: Math.floor(i / 6) * 2,
      w: 2,
      h: 2,
    });

  const timings: number[] = [];
  for (let run = 0; run < 5; run++) {
    // Cold: a new context each run (empty cache).
    const context = await browser.newContext();
    await addSession(context, user.cookie);
    const page = await context.newPage();
    await page.goto(`/c/${canvas.id}`);
    await expect
      .poll(async () => (await testEvents(page)).filter((e) => e.type === 'ready').length, {
        timeout: 30_000,
      })
      .toBe(20);
    // When the last frame said `ready`, in ms since navigation start (not when polling noticed).
    const readyAt = await page.evaluate(() => {
      const events = (window as unknown as { __dpTestEvents: { type: string; at: number }[] })
        .__dpTestEvents;
      const last = Math.max(...events.filter((e) => e.type === 'ready').map((e) => e.at));
      return last - performance.timeOrigin;
    });
    // Then the Edit toggle must respond: its own latency is added.
    const edit = page.getByRole('button', { name: 'Edit', exact: true });
    const clickAt = Date.now();
    await edit.click();
    await expect(edit).toHaveAttribute('aria-pressed', 'true');
    const elapsed = readyAt + (Date.now() - clickAt);
    timings.push(elapsed);
    await context.close();
  }
  timings.sort((a, b) => a - b);
  const median = timings[2] ?? Infinity;
  testInfo.annotations.push({
    type: 'TC-LD-003',
    description: `runs ${timings.map((t) => Math.round(t)).join(', ')} ms; median ${String(Math.round(median))} ms`,
  });
  expect(median).toBeLessThanOrEqual(3000);
});
