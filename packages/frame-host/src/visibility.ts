// Pane visibility (FR-06.3, TC-RT-018): visible only while the iframe intersects the viewport and
// the tab is shown. Reports changes only.

export function watchVisibility(
  element: Element,
  doc: Document,
  onChange: (visible: boolean) => void,
): () => void {
  let inView = true;
  let last = !doc.hidden;
  const update = () => {
    const visible = inView && !doc.hidden;
    if (visible === last) return;
    last = visible;
    onChange(visible);
  };
  const onVisibility = () => {
    update();
  };
  doc.addEventListener('visibilitychange', onVisibility);
  const Observer = doc.defaultView?.IntersectionObserver;
  const observer =
    Observer === undefined
      ? undefined
      : new Observer((entries) => {
          const entry = entries.at(-1);
          if (entry === undefined) return;
          inView = entry.isIntersecting;
          update();
        });
  observer?.observe(element);
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility);
    observer?.disconnect();
  };
}

export const initiallyVisible = (doc: Document): boolean => !doc.hidden;
