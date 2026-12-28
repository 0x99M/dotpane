// Lists the next public holidays in a country from Nager.Date every 6 hours, with the weekday,
// the local name and how many days are left until each one.
const list = document.getElementById('list');
const title = document.getElementById('title');
const count = document.getElementById('count');
const message = document.getElementById('message');
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const month = new Intl.DateTimeFormat('en-GB', { month: 'short' });

function countryName(code) {
  try {
    return regions.of(code) ?? code;
  } catch {
    return code;
  }
}

// Holiday dates are calendar days, so they are read as local midnight, not as UTC.
function localDay(text) {
  const [y, m, d] = text.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function daysLeft(day) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((day.getTime() - today.getTime()) / 86_400_000);
}

function leftText(n) {
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  return `in ${n} days`;
}

function show(text) {
  list.replaceChildren();
  count.textContent = '';
  message.textContent = text;
  message.hidden = false;
}

function row(h, first) {
  const day = localDay(h.date);
  const li = document.createElement('li');
  if (first) li.className = 'first';
  li.innerHTML =
    '<span class="day"><span class="num"></span><span class="mon"></span></span><span class="text"><span class="name"></span><span class="local"></span></span><span class="left"></span>';
  li.querySelector('.num').textContent = String(day.getDate());
  li.querySelector('.mon').textContent = month.format(day);
  li.querySelector('.name').textContent = String(h.name ?? h.localName ?? 'Holiday');
  const notes = [weekday.format(day)];
  if (h.localName && h.localName !== h.name) notes.push(String(h.localName));
  if (h.global === false) notes.push('some regions');
  li.querySelector('.local').textContent = notes.join(' · ');
  li.querySelector('.left').textContent = leftText(daysLeft(day));
  return li;
}

async function load() {
  const code = String(dash.props.country ?? '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{2}$/u.test(code)) {
    title.textContent = 'Public holidays';
    return show('Set a two-letter country code in settings, such as US or DE.');
  }
  title.textContent = countryName(code);
  try {
    const res = await dash.fetch(`https://date.nager.at/api/v3/NextPublicHolidays/${code}`, {
      cache: 3600,
    });
    if (!res.ok) {
      dash.log('Nager.Date answered', res.status);
      return show(
        res.status === 404 || res.status === 500
          ? `Nager.Date has no holidays for ${code}.`
          : `Nager.Date answered ${res.status}. Trying again later.`,
      );
    }
    const text = await res.text();
    /** @type {{ date: string, localName?: string, name?: string, global?: boolean }[]} */
    const all = text.trim() === '' ? [] : JSON.parse(text);
    const next = (Array.isArray(all) ? all : [])
      .filter((h) => h && typeof h.date === 'string' && DATE.test(h.date))
      .filter((h) => daysLeft(localDay(h.date)) >= 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (next.length === 0) return show(`No upcoming public holidays for ${code}.`);
    message.hidden = true;
    count.textContent = `${next.length} ahead`;
    list.replaceChildren(...next.map((h, i) => row(h, i === 0)));
  } catch (err) {
    dash.log('Nager.Date call failed:', err.code ?? err);
    show('Could not reach Nager.Date. Trying again later.');
  }
}

dash.refresh(21600, load);
dash.onProps(load);
