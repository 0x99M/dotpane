// Lists your ten latest Gumroad sales every 10 minutes, with refunds and chargebacks marked
// and a count of today's sales in the header.
const list = document.getElementById('list');
const note = document.getElementById('note');
const today = document.getElementById('today');

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

function price(s) {
  if (typeof s.formatted_total_price === 'string' && s.formatted_total_price)
    return s.formatted_total_price;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: String(s.currency || 'usd'),
    }).format((Number(s.price) || 0) / 100);
  } catch {
    return String((Number(s.price) || 0) / 100);
  }
}

async function load() {
  try {
    // The token sits in the address: Gumroad's v2 API takes it as the access_token parameter.
    const res = await dash.fetch(
      'https://api.gumroad.com/v2/sales?access_token={{secrets.GUMROAD_TOKEN}}',
    );
    if (!res.ok) {
      note.textContent = `Gumroad answered ${String(res.status)}${res.status === 401 ? ' — check the access token' : ''}.`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    if (body?.success === false) {
      note.textContent = `Gumroad: ${String(body.message ?? 'the request failed')}`;
      return;
    }
    const sales = Array.isArray(body?.sales) ? body.sales : [];
    const midnight = new Date().setHours(0, 0, 0, 0);
    const n = sales.filter((s) => Date.parse(s.created_at) >= midnight).length;
    today.textContent = `${String(n)}${n === sales.length && body.next_page_key ? '+' : ''} today`;
    if (sales.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No sales yet.';
      list.replaceChildren(li);
    } else
      list.replaceChildren(
        ...sales.map((s) => {
          const li = document.createElement('li');
          const product = document.createElement('span');
          product.className = 'main';
          product.dataset.dashPrivate = '';
          product.textContent = `${String(s.product_name ?? 'Product')}${s.variants_and_quantity ? ` ${String(s.variants_and_quantity)}` : ''}`;
          const flag = s.chargedback
            ? 'Chargeback'
            : s.refunded
              ? 'Refunded'
              : s.partially_refunded
                ? 'Part refunded'
                : '';
          if (flag) {
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = flag;
            product.append(tag);
          }
          const amount = document.createElement('span');
          amount.className = 'amount';
          amount.dataset.dashPrivate = '';
          amount.textContent = price(s);
          const meta = document.createElement('span');
          meta.className = 'meta';
          meta.dataset.dashPrivate = '';
          meta.textContent = [s.email || s.purchase_email, ago(Date.parse(s.created_at))]
            .filter(Boolean)
            .join(' · ');
          li.append(product, amount, meta);
          return li;
        }),
      );
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent = `Couldn't reach Gumroad (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
