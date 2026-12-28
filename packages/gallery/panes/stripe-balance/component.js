// Asks Stripe for the account's balance every 5 minutes and shows the biggest available
// amount, what is pending in the same currency, and any other currencies below it.
const available = document.getElementById('available');
const note = document.getElementById('note');
const pending = document.getElementById('pending');
const others = document.getElementById('others');
const mode = document.getElementById('mode');

/** Stripe amounts are in the currency's smallest unit (cents); zero-decimal currencies have none. */
function money(amount, currency) {
  const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amount / 10 ** digits);
}

/** What went wrong, in words, under the data (LR-89): a pane's log isn't shown on a canvas. */
function problem(status) {
  if (status === 401) return 'Stripe answered 401 — check the key';
  if (status === 403) return 'Stripe answered 403 — the key has no access';
  if (status === 404) return 'Stripe answered 404 — check the key';
  if (status === 429) return 'Stripe answered 429 — too many calls, trying again soon';
  return `Stripe answered ${status}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Stripe key in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Stripe took too long to answer';
    default:
      return err?.code ? `Could not reach Stripe (${err.code})` : 'Could not read Stripe’s answer';
  }
}

async function load() {
  try {
    const res = await dash.fetch('https://api.stripe.com/v1/balance', {
      headers: { authorization: 'Bearer {{secrets.STRIPE_KEY}}' },
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return dash.log('Stripe answered', res.status, await res.text());
    }

    /** @type {{ livemode: boolean, available: { amount: number, currency: string }[], pending: { amount: number, currency: string }[] }} */
    const balance = await res.json();
    note.textContent = '';
    const sorted = [...balance.available].sort((a, b) => b.amount - a.amount);
    const main = sorted[0];
    mode.textContent = balance.livemode ? '' : 'Test mode';
    if (main === undefined) {
      available.textContent = '–';
      pending.textContent = 'No balance yet';
      others.replaceChildren();
      return;
    }
    const pendingOf = (currency) =>
      balance.pending.find((p) => p.currency === currency)?.amount ?? 0;
    available.textContent = money(main.amount, main.currency);
    pending.textContent = `Available · ${money(pendingOf(main.currency), main.currency)} pending`;
    others.replaceChildren(
      ...sorted.slice(1).map((b) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        const value = document.createElement('span');
        name.textContent = b.currency.toUpperCase();
        value.textContent = money(b.amount, b.currency);
        li.append(name, value);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
    dash.log('Stripe call failed:', err.code ?? err);
  }
}

dash.refresh(300, load);
