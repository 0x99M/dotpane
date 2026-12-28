// Forms in a sandboxed pane (TDD §6.3, SEC-06). The frame's sandbox is exactly `allow-scripts`,
// without `allow-forms`, so browsers stop a form's submission before they fire `submit`: a pane's
// form.addEventListener('submit', …) would never run. Panes are written as ordinary pages, so
// the runtime does the part the sandbox skips. When a submit button is activated (a click, or
// Enter in a field, which browsers turn into a click on the form's default button), when Enter is
// pressed in a form without a submit button, or when pane code calls form.requestSubmit(), it
// checks the form's constraints and dispatches a cancelable `submit` event, unless the browser
// fired one itself. Nothing navigates: the browser still blocks the submission.

type FormWindow = Window & typeof globalThis;

/** Input types where Enter submits the form (HTML's "fields that block implicit submission"). */
const ENTER_SUBMITS = new Set([
  'text',
  'search',
  'url',
  'tel',
  'email',
  'password',
  'date',
  'month',
  'week',
  'time',
  'datetime-local',
  'number',
]);

type Submitter = HTMLButtonElement | HTMLInputElement;

export function installForms(win: FormWindow): void {
  const isSubmitter = (el: unknown): el is Submitter =>
    (el instanceof win.HTMLButtonElement && el.type === 'submit') ||
    (el instanceof win.HTMLInputElement && (el.type === 'submit' || el.type === 'image'));

  // Every `submit` event in the frame, the browser's or ours. Comparing the count before and
  // after an activation tells whether the browser submitted on its own (not sandboxed).
  let submits = 0;
  win.addEventListener(
    'submit',
    () => {
      submits += 1;
    },
    true,
  );

  const fire = (form: HTMLFormElement, submitter: Submitter | null) => {
    if (!form.isConnected) return;
    const validate = !form.noValidate && !(submitter?.formNoValidate ?? false);
    if (validate && !form.reportValidity()) return;
    const init = { bubbles: true, cancelable: true, submitter };
    const event =
      typeof win.SubmitEvent === 'function'
        ? new win.SubmitEvent('submit', init)
        : Object.defineProperty(new win.Event('submit', init), 'submitter', { value: submitter });
    form.dispatchEvent(event);
  };

  /** After the browser's own activation steps: fire unless they submitted. */
  const afterActivation = (form: HTMLFormElement, submitter: Submitter | null) => {
    const before = submits;
    win.setTimeout(() => {
      if (submits === before) fire(form, submitter);
    }, 0);
  };

  win.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    const target = event.target instanceof win.Element ? event.target : null;
    const button = target?.closest('button, input');
    if (!isSubmitter(button) || button.disabled || button.form === null) return;
    afterActivation(button.form, button);
  });

  win.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.key !== 'Enter' || event.isComposing) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const field = event.target;
    if (!(field instanceof win.HTMLInputElement) || !ENTER_SUBMITS.has(field.type)) return;
    const form = field.form;
    if (form === null) return;
    const elements = [...form.elements];
    // With a submit button, the browser clicks it, and the click above takes over.
    if (elements.some(isSubmitter)) return;
    const fields = elements.filter(
      (el) => el instanceof win.HTMLInputElement && ENTER_SUBMITS.has(el.type),
    );
    if (fields.length > 1) return;
    afterActivation(form, null);
  });

  const proto = win.HTMLFormElement.prototype;
  const nativeRequestSubmit = Object.getOwnPropertyDescriptor(proto, 'requestSubmit')?.value as
    ((this: HTMLFormElement, submitter?: HTMLElement | null) => void) | undefined;
  Object.defineProperty(proto, 'requestSubmit', {
    configurable: true,
    writable: true,
    value(this: HTMLFormElement, submitter?: HTMLElement | null) {
      if (submitter !== undefined && submitter !== null) {
        if (!isSubmitter(submitter))
          throw new win.TypeError('The submitter is not a submit button.');
        // Membership, not `submitter.form === this`: the same answer, without relying on identity.
        if (!Array.prototype.includes.call(this.elements, submitter))
          throw new win.DOMException('The submitter is not owned by this form.', 'NotFoundError');
      }
      const before = submits;
      nativeRequestSubmit?.call(this, submitter);
      if (submits === before) fire(this, isSubmitter(submitter) ? submitter : null);
    },
  });
}
