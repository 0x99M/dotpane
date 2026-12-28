// Shows the rows of one Smartsheet sheet every 10 minutes: the primary column as the title and the
// next few columns as labelled chips. With no sheet ID, it picks your most recently changed sheet.
const HOSTS = ['api.smartsheet.com', 'api.smartsheet.eu', 'api.smartsheet.au'];
const AUTH = { authorization: 'Bearer {{secrets.SMARTSHEET_TOKEN}}' };
const list = document.getElementById('list');
const title = document.getElementById('title');
const note = document.getElementById('note');
const message = document.getElementById('message');

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `Smartsheet answered ${err.status}; check the token and region.`;
  if (err?.status === 404) return 'Smartsheet has no sheet with that ID for this token.';
  if (err?.status) return `Smartsheet answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Smartsheet token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Smartsheet did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Smartsheet (${code}).`
    : 'Smartsheet sent an answer the pane could not read.';
}

const host = () => (HOSTS.includes(String(dash.props.host)) ? String(dash.props.host) : HOSTS[0]);

async function get(path, cache) {
  const res = await dash.fetch(`https://${host()}/2.0${path}`, { headers: AUTH, cache });
  if (!res.ok) throw Object.assign(new Error('smartsheet'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

/** The sheet ID from settings, or the most recently modified sheet you can see. */
async function sheetId() {
  const own = String(dash.props.sheetId ?? '').replace(/\D/g, '');
  if (own !== '') return own;
  const { data } = await get('/sheets?pageSize=100', 600);
  const sheets = Array.isArray(data) ? data : [];
  sheets.sort((a, b) => String(b.modifiedAt).localeCompare(String(a.modifiedAt)));
  if (sheets.length === 0) throw Object.assign(new Error('none'), { status: 404 });
  return String(sheets[0].id);
}

/** A cell as text: displayValue first, a tick for checkboxes. */
function cellText(cell, column) {
  if (!cell) return '';
  if (column?.type === 'CHECKBOX') return cell.value === true ? '✓' : '';
  if (column?.type === 'DATE' && /^\d{4}-\d{2}-\d{2}$/.test(String(cell.value)))
    return new Date(`${cell.value}T12:00:00`).toLocaleDateString([], {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  const v = cell.displayValue ?? cell.value;
  return v === null || v === undefined || typeof v === 'object' ? '' : String(v);
}

function chip(text, className = 'chip') {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

async function load() {
  try {
    const id = await sheetId();
    const rows = Math.min(200, Math.max(5, Number(dash.props.rows) || 25));
    const sheet = await get(`/sheets/${id}?pageSize=${rows}&page=1`);
    const columns = (sheet.columns ?? []).filter((c) => !c.hidden);
    const primary = columns.find((c) => c.primary) ?? columns[0];
    const others = columns.filter((c) => c !== primary).slice(0, 4);
    const total = Number(sheet.totalRowCount);
    title.textContent = sheet.name || 'Sheet';
    note.textContent = Number.isFinite(total) ? `${total} rows` : '';
    const items = (sheet.rows ?? []).map((row) => {
      const cells = new Map((row.cells ?? []).map((c) => [c.columnId, c]));
      const li = document.createElement('li');
      const name = cellText(cells.get(primary?.id), primary);
      const meta = chip('', 'meta');
      for (const c of others) {
        const text = cellText(cells.get(c.id), c);
        if (text === '') continue;
        const tag = chip('');
        const label = document.createElement('b');
        label.textContent = `${c.title}: `;
        tag.append(label, text);
        meta.append(tag);
      }
      li.append(
        chip(name || 'Empty row', 'name'),
        chip(row.rowNumber ? `#${row.rowNumber}` : '', 'side'),
        meta,
      );
      return li;
    });
    say(items.length === 0 ? 'This sheet has no rows yet.' : '');
    list.replaceChildren(...items);
  } catch (err) {
    dash.log('Smartsheet call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
