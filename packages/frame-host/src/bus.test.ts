import { describe, expect, it } from 'vitest';

import { type BusMember, CanvasBus } from './bus.ts';

const member = (log: unknown[]): BusMember => ({
  emit: (event, payload) => log.push([event, payload]),
});

describe('CanvasBus', () => {
  it('delivers to subscribers except the sender; leave and unsubscribe stop delivery', () => {
    const bus = new CanvasBus();
    const a: unknown[] = [];
    const b: unknown[] = [];
    const ma = member(a);
    const mb = member(b);
    bus.subscribe(ma, 'tick');
    bus.subscribe(mb, 'tick');
    bus.subscribe(mb, 'other');
    bus.publish(ma, 'tick', 1);
    expect(a).toEqual([]);
    expect(b).toEqual([['tick', 1]]);
    bus.unsubscribe(mb, 'tick');
    bus.unsubscribe(mb, 'never');
    bus.publish(ma, 'tick', 2);
    expect(b).toHaveLength(1);
    bus.leave(mb);
    bus.publish(ma, 'other', 3);
    bus.publish(ma, 'nobody');
    expect(b).toHaveLength(1);
  });
});
