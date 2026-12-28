// A pane's picture for sharing (FR-16.2, FR-16.3, OQ-100). The host can't read a cross-origin
// sandboxed frame's pixels (SEC-06), so the frame draws itself: a copy of its document, with
// canvases and images it may copy turned into data URLs, form values written into attributes and
// `data-dash-private` text blanked and blurred, is serialized into an SVG foreignObject, drawn on a
// canvas and returned as a PNG Blob. Nothing here changes the live page, the sandbox or the CSP.
// Images the frame may not copy (another site's pictures without CORS) become grey boxes.
import { FRAME } from '@dotpane/shared/constants';

export const PRIVATE_SELECTOR = '[data-dash-private]';
/**
 * The small note a pane shows while something of it is blurred on a shared canvas (OQ-116,
 * screen 20): the declarations of a rule on the document's `::after`. Drawn by the frame itself,
 * so it needs no message to the host.
 */
export const BLUR_NOTE =
  "content: 'Blurred by the owner'; position: fixed; right: 6px; bottom: 6px; " +
  'z-index: 2147483647; padding: 2px 8px; border-radius: 999px; ' +
  'background: rgba(26, 28, 31, 0.82); color: #fff; ' +
  'font: 600 11px/1.5 system-ui, sans-serif; pointer-events: none;';
const PLACEHOLDER = 'background:#e3e6ea;border-radius:6px;';
const BLUR = 'filter:blur(6px);';
/** Dropped from the copy: nothing in it may run, load or embed anything. */
const DROP = 'script, noscript, link, iframe, object, embed, base, meta[http-equiv]';
const MEDIA = 'canvas, img, video';

type DataUrlOf = (element: Element) => string | undefined;

const lower = (element: Element) => element.tagName.toLowerCase();

function addStyle(element: Element, css: string): void {
  element.setAttribute('style', `${element.getAttribute('style') ?? ''};${css}`);
}

/** Letters and digits become `0`, so a blurred value shows its length and nothing else. */
export function blank(text: string): string {
  return text.replace(/[\p{L}\p{N}]/gu, '0');
}

/** A box of the same size, for a picture the frame may not copy. */
function placeholder(doc: Document, original: Element): Element {
  const box = doc.createElement('span');
  const rect = original.getBoundingClientRect();
  const width = rect.width || Number(original.getAttribute('width')) || 0;
  const height = rect.height || Number(original.getAttribute('height')) || 0;
  box.setAttribute(
    'style',
    `${original.getAttribute('style') ?? ''};display:inline-block;width:${String(width)}px;height:${String(height)}px;${PLACEHOLDER}`,
  );
  const cls = original.getAttribute('class');
  if (cls !== null) box.setAttribute('class', cls);
  return box;
}

function copyMedia(original: Element, copy: Element, dataUrlOf: DataUrlOf): void {
  const doc = copy.ownerDocument;
  const url = dataUrlOf(original);
  if (url === undefined) {
    copy.replaceWith(placeholder(doc, original));
    return;
  }
  if (lower(copy) === 'img') {
    for (const name of ['srcset', 'sizes', 'loading', 'crossorigin', 'decoding'])
      copy.removeAttribute(name);
    copy.setAttribute('src', url);
    return;
  }
  // A canvas or a video becomes an image of its current frame, at the size it shows.
  const img = doc.createElement('img');
  for (const name of ['class', 'style', 'id']) {
    const value = original.getAttribute(name);
    if (value !== null) img.setAttribute(name, value);
  }
  const rect = original.getBoundingClientRect();
  const width = rect.width || Number(original.getAttribute('width')) || 0;
  const height = rect.height || Number(original.getAttribute('height')) || 0;
  if (width > 0) img.setAttribute('width', String(width));
  if (height > 0) img.setAttribute('height', String(height));
  img.setAttribute('src', url);
  copy.replaceWith(img);
}

/** What the user typed or picked shows in the copy (the clone keeps only the markup). */
function copyFormState(doc: Document, copy: Element): void {
  const originals = doc.querySelectorAll('input, textarea, select');
  const copies = copy.querySelectorAll('input, textarea, select');
  originals.forEach((original, i) => {
    const target = copies[i];
    if (target === undefined) return;
    const tag = lower(original);
    if (tag === 'input') {
      const input = original as HTMLInputElement;
      const type = input.type;
      if (type === 'checkbox' || type === 'radio') {
        if (input.checked) target.setAttribute('checked', '');
        else target.removeAttribute('checked');
      } else if (type === 'password' || type === 'file' || type === 'hidden') {
        target.setAttribute('value', '');
      } else target.setAttribute('value', input.value);
    } else if (tag === 'textarea') {
      target.textContent = (original as HTMLTextAreaElement).value;
    } else {
      const options = target.querySelectorAll('option');
      [...(original as HTMLSelectElement).options].forEach((option, j) => {
        if (option.selected) options[j]?.setAttribute('selected', '');
        else options[j]?.removeAttribute('selected');
      });
    }
  });
}

function hidePrivateIn(root: Element): void {
  const doc = root.ownerDocument;
  for (const element of root.querySelectorAll(PRIVATE_SELECTOR)) {
    const walker = doc.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode())
      node.nodeValue = blank(node.nodeValue ?? '');
    const fields = [element, ...element.querySelectorAll('input, textarea, option')];
    for (const field of fields) {
      const value = field.getAttribute('value');
      if (value !== null) field.setAttribute('value', blank(value));
    }
    addStyle(element, BLUR);
  }
}

/**
 * The copy of `doc` that is drawn: media first (paired with the live elements by document order,
 * which a deep clone keeps), then form state, then the private values, then everything that could
 * run or load is dropped.
 */
export function prepareCopy(doc: Document, hidePrivate: boolean, dataUrlOf: DataUrlOf): Element {
  const copy = doc.documentElement.cloneNode(true) as Element;
  copyFormState(doc, copy);
  const originals = [...doc.querySelectorAll(MEDIA)];
  const copies = [...copy.querySelectorAll(MEDIA)];
  originals.forEach((original, i) => {
    const target = copies[i];
    if (target !== undefined) copyMedia(original, target, dataUrlOf);
  });
  if (hidePrivate) hidePrivateIn(copy);
  for (const element of copy.querySelectorAll(DROP)) element.remove();
  return copy;
}

/** A data URL of what a canvas, image or video shows, or undefined if the frame may not copy it. */
export function dataUrlIn(doc: Document): DataUrlOf {
  return (element) => {
    try {
      const tag = lower(element);
      if (tag === 'canvas') return (element as HTMLCanvasElement).toDataURL('image/png');
      if (tag === 'img') {
        const img = element as HTMLImageElement;
        const src = img.currentSrc === '' ? (img.getAttribute('src') ?? '') : img.currentSrc;
        if (src.startsWith('data:')) return src;
        if (!img.complete || img.naturalWidth === 0) return undefined;
        return draw(doc, img, img.naturalWidth, img.naturalHeight);
      }
      if (tag === 'video') {
        const video = element as HTMLVideoElement;
        if (video.readyState < 2 || video.videoWidth === 0) return undefined;
        return draw(doc, video, video.videoWidth, video.videoHeight);
      }
      return undefined;
    } catch {
      return undefined; // a tainted canvas: another site's picture without CORS
    }
  };
}

function draw(doc: Document, source: CanvasImageSource, width: number, height: number): string {
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no 2d context');
  context.drawImage(source, 0, 0);
  return canvas.toDataURL('image/png');
}

export interface SnapshotWindow {
  document: Document;
  scrollX: number;
  scrollY: number;
  XMLSerializer: typeof XMLSerializer;
  Image: typeof Image;
}

/**
 * Takes the browser APIs it needs when the runtime installs, before any pane code runs, and
 * returns the function that draws the frame's viewport as a PNG at `scale` (sides capped at
 * FRAME.snapshotMaxSide).
 */
export function createSnapshotter(win: SnapshotWindow) {
  const { XMLSerializer: Serializer, Image: ImageCtor } = win;
  return async (scale: number, hidePrivate: boolean): Promise<Blob | undefined> => {
    const doc = win.document;
    const root = doc.documentElement;
    const width = root.clientWidth;
    const height = root.clientHeight;
    if (width <= 0 || height <= 0) return undefined;
    const factor = Math.min(scale, FRAME.snapshotMaxSide / Math.max(width, height));
    const copy = prepareCopy(doc, hidePrivate, dataUrlIn(doc));
    const markup = new Serializer().serializeToString(copy);
    const x = Math.max(0, win.scrollX);
    const y = Math.max(0, win.scrollY);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}">` +
      `<foreignObject x="${String(-x)}" y="${String(-y)}" width="${String(width + x)}" height="${String(height + y)}">` +
      `${markup}</foreignObject></svg>`;
    const image = new ImageCtor();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = doc.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * factor));
    canvas.height = Math.max(1, Math.round(height * factor));
    const context = canvas.getContext('2d');
    if (context === null) return undefined;
    context.scale(canvas.width / width, canvas.height / height);
    context.drawImage(image, 0, 0, width, height);
    return new Promise((resolve) => {
      canvas.toBlob((blob) => {
        resolve(blob ?? undefined);
      }, 'image/png');
    });
  };
}
