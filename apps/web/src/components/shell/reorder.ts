/** `items` with the element at `from` moved to index `to` (clamped). Returns a new array. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const out = [...items];
  if (from < 0 || from >= out.length) return out;
  const target = Math.min(Math.max(to, 0), out.length - 1);
  const [item] = out.splice(from, 1) as [T];
  out.splice(target, 0, item);
  return out;
}

/** The target index for Alt+↑ / Alt+↓, or undefined for any other key (UI-BASIC §2). */
export function keyboardMove(
  event: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean },
  index: number,
  count: number,
): number | undefined {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
  if (event.key === 'ArrowUp' && index > 0) return index - 1;
  if (event.key === 'ArrowDown' && index < count - 1) return index + 1;
  return undefined;
}
