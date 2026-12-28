// A well-known Bible verse each day from bible-api.com (keyless, public-domain translations):
// the day of the year picks a reference from the list below; one call a day, kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const TRANSLATIONS = {
  'World English Bible': 'web',
  'King James Version': 'kjv',
  'American Standard Version (1901)': 'asv',
  'Berean Standard Bible': 'bsb',
  'Bible in Basic English': 'bbe',
  'World English Bible, British Edition': 'webbe',
  'Darby Bible': 'darby',
  'Douay-Rheims 1899 American Edition': 'dra',
};
const VERSES = [
  'Genesis 1:1',
  'Genesis 1:27',
  'Genesis 28:15',
  'Exodus 14:14',
  'Exodus 33:14',
  'Numbers 6:24-26',
  'Deuteronomy 31:6',
  'Joshua 1:9',
  'Ruth 1:16',
  '1 Samuel 16:7',
  '2 Chronicles 7:14',
  'Nehemiah 8:10',
  'Job 19:25',
  'Psalm 1:1-2',
  'Psalm 16:11',
  'Psalm 19:1',
  'Psalm 19:14',
  'Psalm 23:1-3',
  'Psalm 27:1',
  'Psalm 34:8',
  'Psalm 37:4',
  'Psalm 46:1',
  'Psalm 46:10',
  'Psalm 51:10',
  'Psalm 55:22',
  'Psalm 90:12',
  'Psalm 91:1-2',
  'Psalm 100:4-5',
  'Psalm 103:1-2',
  'Psalm 118:24',
  'Psalm 119:105',
  'Psalm 121:1-2',
  'Psalm 139:14',
  'Psalm 145:18',
  'Psalm 147:3',
  'Proverbs 3:5-6',
  'Proverbs 4:23',
  'Proverbs 16:3',
  'Proverbs 16:9',
  'Proverbs 17:17',
  'Proverbs 18:10',
  'Proverbs 22:6',
  'Ecclesiastes 3:1',
  'Ecclesiastes 4:9-10',
  'Isaiah 9:6',
  'Isaiah 26:3',
  'Isaiah 40:8',
  'Isaiah 40:31',
  'Isaiah 41:10',
  'Isaiah 43:2',
  'Isaiah 55:8-9',
  'Jeremiah 29:11',
  'Lamentations 3:22-23',
  'Micah 6:8',
  'Habakkuk 3:19',
  'Zephaniah 3:17',
  'Matthew 5:9',
  'Matthew 5:14-16',
  'Matthew 6:33',
  'Matthew 6:34',
  'Matthew 7:7',
  'Matthew 7:12',
  'Matthew 11:28-30',
  'Matthew 22:37-39',
  'Matthew 28:20',
  'Mark 10:27',
  'Mark 11:24',
  'Luke 1:37',
  'Luke 6:31',
  'Luke 6:38',
  'John 1:5',
  'John 3:16',
  'John 8:12',
  'John 10:10',
  'John 13:34-35',
  'John 14:6',
  'John 14:27',
  'John 15:12-13',
  'John 16:33',
  'Acts 1:8',
  'Romans 5:8',
  'Romans 8:28',
  'Romans 8:38-39',
  'Romans 12:2',
  'Romans 12:12',
  'Romans 15:13',
  '1 Corinthians 10:13',
  '1 Corinthians 13:4-7',
  '1 Corinthians 16:14',
  '2 Corinthians 4:16-18',
  '2 Corinthians 5:17',
  '2 Corinthians 12:9',
  'Galatians 5:22-23',
  'Galatians 6:9',
  'Ephesians 2:8-9',
  'Ephesians 4:32',
  'Philippians 4:6-7',
  'Philippians 4:8',
  'Philippians 4:13',
  'Colossians 3:23',
  '1 Thessalonians 5:16-18',
  '2 Timothy 1:7',
  'Hebrews 11:1',
  'Hebrews 12:1',
  'Hebrews 13:8',
  'James 1:5',
  'James 1:17',
  '1 Peter 5:7',
  '1 John 4:18',
  '1 John 4:19',
  'Revelation 21:4',
];

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  if (text) $('verse').hidden = true;
}

function today() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayOfYear() {
  const d = new Date();
  return Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / 864e5);
}

function show(v) {
  $('text').textContent = v.text;
  $('ref').textContent = v.reference;
  $('tr').textContent = v.translation;
  say('');
  $('verse').hidden = false;
}

async function load() {
  const day = today();
  const name =
    String(dash.props.translation) in TRANSLATIONS
      ? String(dash.props.translation)
      : 'World English Bible';
  const tr = TRANSLATIONS[name];
  try {
    /** @type {any} */
    const kept = await dash.storage.get('verse').catch(() => undefined);
    if (kept?.day === day && kept.tr === tr && kept.verse?.text) return show(kept.verse);
    const ref = VERSES[(dayOfYear() + new Date().getFullYear()) % VERSES.length];
    const res = await dash.fetch(
      `https://bible-api.com/${encodeURIComponent(ref)}?translation=${tr}`,
      { cache: 3600 },
    );
    if (res.status === 429) return say('bible-api.com is busy — trying again shortly.');
    if (!res.ok) return say(`bible-api.com answered ${String(res.status)} — trying again later.`);
    /** @type {any} */
    const data = await res.json();
    const text = String(data?.text ?? '')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!text) return say('No verse found today. Trying again later.');
    const verse = {
      text,
      reference: String(data.reference || ref),
      translation: String(data.translation_name || name),
    };
    show(verse);
    await dash.storage.set('verse', { day, tr, verse }).catch(() => undefined);
  } catch (err) {
    say(`Could not reach bible-api.com (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
