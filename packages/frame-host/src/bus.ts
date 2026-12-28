// The event bus between the frames of one canvas (TDD §6.4 `emit`/`subscribe`, FR-06.2). Each
// canvas has its own bus, so events never cross canvases (TC-RT-013).
import type { JsonValue } from '@dotpane/shared';

export interface BusMember {
  /** Delivers `event` into the member's frame. */
  emit(event: string, payload?: JsonValue): void;
}

export class CanvasBus {
  readonly #subscribers = new Map<string, Set<BusMember>>();

  subscribe(member: BusMember, event: string): void {
    let set = this.#subscribers.get(event);
    if (set === undefined) {
      set = new Set();
      this.#subscribers.set(event, set);
    }
    set.add(member);
  }

  unsubscribe(member: BusMember, event: string): void {
    const set = this.#subscribers.get(event);
    if (set === undefined) return;
    set.delete(member);
    if (set.size === 0) this.#subscribers.delete(event);
  }

  /** Removes `member` from every event (on destroy). */
  leave(member: BusMember): void {
    for (const event of [...this.#subscribers.keys()]) this.unsubscribe(member, event);
  }

  /** Delivers to every subscriber except the sender. */
  publish(from: BusMember, event: string, payload?: JsonValue): void {
    for (const member of [...(this.#subscribers.get(event) ?? [])])
      if (member !== from) member.emit(event, payload);
  }
}
