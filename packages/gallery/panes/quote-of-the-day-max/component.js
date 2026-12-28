// A quote book: a quote for each day from about 200 public-domain quotes (authors who died
// before 1955), a topic filter, favourites, your own quotes and the days' history, all kept
// in dash.storage. No network. Each line below is: text|author|work|topic.
const QUOTES = `
All the world's a stage, and all the men and women merely players.|William Shakespeare|As You Like It|life
The fault, dear Brutus, is not in our stars, but in ourselves.|William Shakespeare|Julius Caesar|wisdom
This above all: to thine own self be true.|William Shakespeare|Hamlet|wisdom
There is nothing either good or bad, but thinking makes it so.|William Shakespeare|Hamlet|wisdom
Brevity is the soul of wit.|William Shakespeare|Hamlet|humour
We are such stuff as dreams are made on, and our little life is rounded with a sleep.|William Shakespeare|The Tempest|life
Cowards die many times before their deaths; the valiant never taste of death but once.|William Shakespeare|Julius Caesar|courage
The course of true love never did run smooth.|William Shakespeare|A Midsummer Night's Dream|love
Love looks not with the eyes, but with the mind.|William Shakespeare|A Midsummer Night's Dream|love
What's past is prologue.|William Shakespeare|The Tempest|time
Our doubts are traitors, and make us lose the good we oft might win, by fearing to attempt.|William Shakespeare|Measure for Measure|courage
How far that little candle throws his beams! So shines a good deed in a naughty world.|William Shakespeare|The Merchant of Venice|kindness
The quality of mercy is not strain'd.|William Shakespeare|The Merchant of Venice|kindness
Some are born great, some achieve greatness, and some have greatness thrust upon 'em.|William Shakespeare|Twelfth Night|work
Love all, trust a few, do wrong to none.|William Shakespeare|All's Well That Ends Well|wisdom
Sweet are the uses of adversity.|William Shakespeare|As You Like It|courage
Men at some time are masters of their fates.|William Shakespeare|Julius Caesar|courage
Early to bed and early to rise, makes a man healthy, wealthy and wise.|Benjamin Franklin|Poor Richard's Almanack, 1735|work
Lost time is never found again.|Benjamin Franklin|Poor Richard's Almanack, 1748|time
Well done is better than well said.|Benjamin Franklin|Poor Richard's Almanack, 1737|work
Fish and visitors stink in three days.|Benjamin Franklin|Poor Richard's Almanack, 1736|humour
Dost thou love life, then do not squander time; for that's the stuff life is made of.|Benjamin Franklin|Poor Richard's Almanack, 1746|time
In this world nothing can be said to be certain, except death and taxes.|Benjamin Franklin|Letter to Jean-Baptiste Le Roy, 1789|humour
Trust thyself: every heart vibrates to that iron string.|Ralph Waldo Emerson|Self-Reliance|courage
A foolish consistency is the hobgoblin of little minds.|Ralph Waldo Emerson|Self-Reliance|wisdom
To be great is to be misunderstood.|Ralph Waldo Emerson|Self-Reliance|courage
Nothing great was ever achieved without enthusiasm.|Ralph Waldo Emerson|Circles|work
The only way to have a friend is to be one.|Ralph Waldo Emerson|Friendship|friendship
In the woods, we return to reason and faith.|Ralph Waldo Emerson|Nature|nature
Nothing can bring you peace but yourself.|Ralph Waldo Emerson|Self-Reliance|happiness
I went to the woods because I wished to live deliberately.|Henry David Thoreau|Walden|nature
The mass of men lead lives of quiet desperation.|Henry David Thoreau|Walden|life
Our life is frittered away by detail. Simplify, simplify.|Henry David Thoreau|Walden|life
If a man does not keep pace with his companions, perhaps it is because he hears a different drummer.|Henry David Thoreau|Walden|courage
Rather than love, than money, than fame, give me truth.|Henry David Thoreau|Walden|wisdom
Heaven is under our feet as well as over our heads.|Henry David Thoreau|Walden|nature
Time is but the stream I go a-fishing in.|Henry David Thoreau|Walden|time
In wildness is the preservation of the world.|Henry David Thoreau|Walking|nature
It is never too late to give up our prejudices.|Henry David Thoreau|Walden|learning
If you have built castles in the air, your work need not be lost; that is where they should be. Now put the foundations under them.|Henry David Thoreau|Walden|work
A house divided against itself cannot stand.|Abraham Lincoln|Speech at Springfield, 1858|wisdom
With malice toward none, with charity for all.|Abraham Lincoln|Second Inaugural Address, 1865|kindness
We are not enemies, but friends. We must not be enemies.|Abraham Lincoln|First Inaugural Address, 1861|friendship
The report of my death was an exaggeration.|Mark Twain|New York Journal, 1897|humour
Man is the only animal that blushes. Or needs to.|Mark Twain|Following the Equator|humour
Always do right. This will gratify some people, and astonish the rest.|Mark Twain|Note to the Young People's Society, 1901|wisdom
Courage is resistance to fear, mastery of fear, not absence of fear.|Mark Twain|Pudd'nhead Wilson|courage
Let us endeavor so to live that when we come to die even the undertaker will be sorry.|Mark Twain|Pudd'nhead Wilson|humour
Few things are harder to put up with than the annoyance of a good example.|Mark Twain|Pudd'nhead Wilson|humour
Truth is stranger than fiction, but it is because Fiction is obliged to stick to possibilities; Truth isn't.|Mark Twain|Following the Equator|wisdom
Put all your eggs in the one basket and watch that basket.|Mark Twain|Pudd'nhead Wilson|work
Habit is habit, and not to be flung out of the window by any man, but coaxed down-stairs a step at a time.|Mark Twain|Pudd'nhead Wilson|learning
Every one is a moon, and has a dark side which he never shows to anybody.|Mark Twain|Following the Equator|life
I can resist everything except temptation.|Oscar Wilde|Lady Windermere's Fan|humour
We are all in the gutter, but some of us are looking at the stars.|Oscar Wilde|Lady Windermere's Fan|courage
There is only one thing in the world worse than being talked about, and that is not being talked about.|Oscar Wilde|The Picture of Dorian Gray|humour
Experience is the name every one gives to their mistakes.|Oscar Wilde|Lady Windermere's Fan|learning
To love oneself is the beginning of a lifelong romance.|Oscar Wilde|An Ideal Husband|love
The truth is rarely pure and never simple.|Oscar Wilde|The Importance of Being Earnest|wisdom
Nothing that is worth knowing can be taught.|Oscar Wilde|The Critic as Artist|learning
To live is the rarest thing in the world. Most people exist, that is all.|Oscar Wilde|The Soul of Man under Socialism|life
It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.|Jane Austen|Pride and Prejudice|love
I declare after all there is no enjoyment like reading!|Jane Austen|Pride and Prejudice|learning
There is no charm equal to tenderness of heart.|Jane Austen|Emma|kindness
Think only of the past as its remembrance gives you pleasure.|Jane Austen|Pride and Prejudice|happiness
One half of the world cannot understand the pleasures of the other.|Jane Austen|Emma|wisdom
It was the best of times, it was the worst of times.|Charles Dickens|A Tale of Two Cities|time
I will honour Christmas in my heart, and try to keep it all the year.|Charles Dickens|A Christmas Carol|kindness
Annual income twenty pounds, annual expenditure nineteen nineteen and six, result happiness.|Charles Dickens|David Copperfield|happiness
Reflect upon your present blessings, of which every man has many; not on your past misfortunes, of which all men have some.|Charles Dickens|Sketches by Boz|happiness
No longer talk at all about the kind of man that a good man ought to be, but be such.|Marcus Aurelius|Meditations, tr. George Long|wisdom
The universe is transformation: life is opinion.|Marcus Aurelius|Meditations, tr. George Long|life
The best way of avenging thyself is not to become like the wrong doer.|Marcus Aurelius|Meditations, tr. George Long|kindness
Look within. Within is the fountain of good, and it will ever bubble up, if thou wilt ever dig.|Marcus Aurelius|Meditations, tr. George Long|wisdom
How much more grievous are the consequences of anger than the causes of it.|Marcus Aurelius|Meditations, tr. George Long|wisdom
While we are postponing, life speeds by.|Seneca|Letters to Lucilius, tr. Richard Gummere|time
It is not the man who has too little, but the man who craves more, that is poor.|Seneca|Letters to Lucilius, tr. Richard Gummere|happiness
We suffer more often in imagination than in reality.|Seneca|Letters to Lucilius, tr. Richard Gummere|courage
Learning without thought is labour lost; thought without learning is perilous.|Confucius|Analects, tr. James Legge|learning
What you do not want done to yourself, do not do to others.|Confucius|Analects, tr. James Legge|kindness
To see what is right and not to do it is want of courage.|Confucius|Analects, tr. James Legge|courage
When we see men of worth, we should think of equalling them.|Confucius|Analects, tr. James Legge|learning
The journey of a thousand li commences with a single step.|Laozi|Tao Te Ching, tr. James Legge|work
The unexamined life is not worth living.|Socrates|Plato's Apology, tr. Benjamin Jowett|wisdom
You cannot step twice into the same rivers; for fresh waters are ever flowing in upon you.|Heraclitus|Fragments, tr. John Burnet|time
Men are disturbed not by things, but by the principles and notions which they form concerning things.|Epictetus|Enchiridion, tr. T. W. Higginson|wisdom
All that we are is the result of what we have thought.|The Dhammapada|tr. F. Max Müller|wisdom
Life is short, and the Art long.|Hippocrates|Aphorisms, tr. Francis Adams|work
Give me a place to stand, and I will move the earth.|Archimedes|as quoted by Pappus of Alexandria|courage
Fortune favours the bold.|Virgil|Aeneid, Book X|courage
Who will guard the guards themselves?|Juvenal|Satires|wisdom
I am human, and I think nothing human is alien to me.|Terence|The Self-Tormentor|kindness
I came, I saw, I conquered.|Julius Caesar|as reported by Plutarch|courage
To every thing there is a season, and a time to every purpose under the heaven.|Ecclesiastes|King James Bible|time
It is not the critic who counts.|Theodore Roosevelt|Citizenship in a Republic, 1910|courage
Far and away the best prize that life offers is the chance to work hard at work worth doing.|Theodore Roosevelt|Labor Day address, 1903|work
The only thing we have to fear is fear itself.|Franklin D. Roosevelt|First Inaugural Address, 1933|courage
To travel hopefully is a better thing than to arrive.|Robert Louis Stevenson|El Dorado|life
There is no duty we so much underrate as the duty of being happy.|Robert Louis Stevenson|An Apology for Idlers|happiness
Happy families are all alike; every unhappy family is unhappy in its own way.|Leo Tolstoy|Anna Karenina, tr. Constance Garnett|life
Do I contradict myself? Very well then I contradict myself, (I am large, I contain multitudes.)|Walt Whitman|Song of Myself|humour
"Hope" is the thing with feathers, that perches in the soul.|Emily Dickinson|Poem 254|courage
Forever is composed of Nows.|Emily Dickinson|Poem 624|time
The Brain is wider than the Sky.|Emily Dickinson|Poem 632|learning
A thing of beauty is a joy for ever.|John Keats|Endymion|nature
Heard melodies are sweet, but those unheard are sweeter.|John Keats|Ode on a Grecian Urn|love
To see a World in a Grain of Sand, and a Heaven in a Wild Flower.|William Blake|Auguries of Innocence|nature
The road of excess leads to the palace of wisdom.|William Blake|The Marriage of Heaven and Hell|wisdom
Energy is Eternal Delight.|William Blake|The Marriage of Heaven and Hell|happiness
To err is human, to forgive divine.|Alexander Pope|An Essay on Criticism|kindness
A little learning is a dang'rous thing.|Alexander Pope|An Essay on Criticism|learning
Hope springs eternal in the human breast.|Alexander Pope|An Essay on Man|courage
Fools rush in where angels fear to tread.|Alexander Pope|An Essay on Criticism|humour
No man is an island, entire of itself.|John Donne|Devotions upon Emergent Occasions|friendship
The mind is its own place, and in itself can make a Heav'n of Hell, a Hell of Heav'n.|John Milton|Paradise Lost|wisdom
They also serve who only stand and wait.|John Milton|On His Blindness|work
Knowledge itself is power.|Francis Bacon|Meditationes Sacrae|learning
Some books are to be tasted, others to be swallowed, and some few to be chewed and digested.|Francis Bacon|Of Studies|learning
Reading maketh a full man; conference a ready man; and writing an exact man.|Francis Bacon|Of Studies|learning
When a man is tired of London, he is tired of life.|Samuel Johnson|Boswell's Life of Johnson|life
No man but a blockhead ever wrote, except for money.|Samuel Johnson|Boswell's Life of Johnson|humour
We must cultivate our garden.|Voltaire|Candide|work
The best is the enemy of the good.|Voltaire|La Bégueule|work
I cannot live without books.|Thomas Jefferson|Letter to John Adams, 1815|learning
What do we live for, if it is not to make life less difficult to each other?|George Eliot|Middlemarch|kindness
Whatever our souls are made of, his and mine are the same.|Emily Brontë|Wuthering Heights|love
Why, sometimes I've believed as many as six impossible things before breakfast.|Lewis Carroll|Through the Looking-Glass|humour
It's no use going back to yesterday, because I was a different person then.|Lewis Carroll|Alice's Adventures in Wonderland|time
Begin at the beginning, and go on till you come to the end: then stop.|Lewis Carroll|Alice's Adventures in Wonderland|work
An adventure is only an inconvenience rightly considered.|G. K. Chesterton|On Running After One's Hat|courage
Work is love made visible.|Kahlil Gibran|The Prophet|work
Let your life lightly dance on the edges of Time like dew on the tip of a leaf.|Rabindranath Tagore|Stray Birds|life
Clouds come floating into my life, no longer to carry rain or usher storm, but to add color to my sunset sky.|Rabindranath Tagore|Stray Birds|happiness
If you can keep your head when all about you are losing theirs and blaming it on you.|Rudyard Kipling|If—|courage
Genius is one per cent inspiration, ninety-nine per cent perspiration.|Thomas Edison|as quoted in Harper's Monthly, 1932|work
All that we see or seem is but a dream within a dream.|Edgar Allan Poe|A Dream Within a Dream|life
The Child is father of the Man.|William Wordsworth|My Heart Leaps Up|life
The world is too much with us.|William Wordsworth|The World Is Too Much with Us|nature
If Winter comes, can Spring be far behind?|Percy Bysshe Shelley|Ode to the West Wind|courage
The best laid schemes o' mice an' men gang aft agley.|Robert Burns|To a Mouse|humour
'Tis strange, but true; for truth is always strange; stranger than fiction.|Lord Byron|Don Juan|wisdom
'Tis better to have loved and lost than never to have loved at all.|Alfred, Lord Tennyson|In Memoriam A.H.H.|love
To strive, to seek, to find, and not to yield.|Alfred, Lord Tennyson|Ulysses|courage
Ah, but a man's reach should exceed his grasp, or what's a heaven for?|Robert Browning|Andrea del Sarto|courage
Grow old along with me! The best is yet to be.|Robert Browning|Rabbi Ben Ezra|love
How do I love thee? Let me count the ways.|Elizabeth Barrett Browning|Sonnets from the Portuguese, 43|love
Into each life some rain must fall.|Henry Wadsworth Longfellow|The Rainy Day|life
Lives of great men all remind us we can make our lives sublime.|Henry Wadsworth Longfellow|A Psalm of Life|courage
In every walk with Nature one receives far more than he seeks.|John Muir|Steep Trails|nature
The mountains are calling and I must go.|John Muir|Letter to his sister Sarah, 1873|nature
Tread softly because you tread on my dreams.|W. B. Yeats|He Wishes for the Cloths of Heaven|love
When you have eliminated the impossible, whatever remains, however improbable, must be the truth.|Arthur Conan Doyle|The Sign of the Four|wisdom
You see, but you do not observe.|Arthur Conan Doyle|A Scandal in Bohemia|learning
Vision is the art of seeing things invisible.|Jonathan Swift|Thoughts on Various Subjects|wisdom
Blessed is he who has found his work; let him ask no other blessedness.|Thomas Carlyle|Past and Present|work
There is no wealth but life.|John Ruskin|Unto This Last|life
Have nothing in your houses that you do not know to be useful, or believe to be beautiful.|William Morris|The Beauty of Life|happiness
If there is no struggle, there is no progress.|Frederick Douglass|West India Emancipation speech, 1857|courage
Failure is impossible.|Susan B. Anthony|Birthday speech, 1906|courage
The art of being wise is the art of knowing what to overlook.|William James|The Principles of Psychology|wisdom
Patience, n. A minor form of despair, disguised as a virtue.|Ambrose Bierce|The Devil's Dictionary|humour
There are two ways of spreading light: to be the candle or the mirror that reflects it.|Edith Wharton|Vesalius in Zante|kindness
A woman must have money and a room of her own if she is to write fiction.|Virginia Woolf|A Room of One's Own|work
One cannot think well, love well, sleep well, if one has not dined well.|Virginia Woolf|A Room of One's Own|happiness
So we beat on, boats against the current, borne back ceaselessly into the past.|F. Scott Fitzgerald|The Great Gatsby|time
Beware; for I am fearless, and therefore powerful.|Mary Shelley|Frankenstein|courage
Oh, what a tangled web we weave, when first we practise to deceive!|Walter Scott|Marmion|wisdom
Where ignorance is bliss, 'tis folly to be wise.|Thomas Gray|Ode on a Distant Prospect of Eton College|humour
He who can, does. He who cannot, teaches.|George Bernard Shaw|Man and Superman|humour
If I have seen further it is by standing on the shoulders of Giants.|Isaac Newton|Letter to Robert Hooke, 1675|learning
In the fields of observation chance favours only the prepared mind.|Louis Pasteur|Lecture at Lille, 1854|learning
The great tragedy of Science: the slaying of a beautiful hypothesis by an ugly fact.|Thomas Henry Huxley|Biogenesis and Abiogenesis|learning
When you can measure what you are speaking about, and express it in numbers, you know something about it.|Lord Kelvin|Lecture, 1883|learning
It is always darkest just before the day dawneth.|Thomas Fuller|A Pisgah-Sight of Palestine|courage
Living well is the best revenge.|George Herbert|Jacula Prudentum|happiness
The heart has its reasons, which reason does not know.|Blaise Pascal|Pensées|love
I have made this letter longer than usual, only because I have not had the time to make it shorter.|Blaise Pascal|Provincial Letters|humour
I think, therefore I am.|René Descartes|Discourse on the Method|wisdom
It is better to be a human being dissatisfied than a pig satisfied.|John Stuart Mill|Utilitarianism|happiness
There is grandeur in this view of life.|Charles Darwin|On the Origin of Species|nature
Life is the art of drawing sufficient conclusions from insufficient premises.|Samuel Butler|Note-Books|life
Whatever is worth doing at all, is worth doing well.|Lord Chesterfield|Letters to His Son, 1746|work
Laugh, and the world laughs with you; weep, and you weep alone.|Ella Wheeler Wilcox|Solitude|friendship
Give me your tired, your poor, your huddled masses yearning to breathe free.|Emma Lazarus|The New Colossus|kindness
The Owl and the Pussy-cat went to sea in a beautiful pea-green boat.|Edward Lear|The Owl and the Pussy-cat|humour
I like work: it fascinates me. I can sit and look at it for hours.|Jerome K. Jerome|Three Men in a Boat|humour
There is nothing, absolutely nothing, half so much worth doing as simply messing about in boats.|Kenneth Grahame|The Wind in the Willows|happiness
All children, except one, grow up.|J. M. Barrie|Peter and Wendy|life
To die will be an awfully big adventure.|J. M. Barrie|Peter Pan|courage
There is no place like home.|L. Frank Baum|The Wonderful Wizard of Oz|happiness
I'm not afraid of storms, for I'm learning how to sail my ship.|Louisa May Alcott|Little Women|courage
I would prefer not to.|Herman Melville|Bartleby, the Scrivener|humour
A sharp tongue is the only edged tool that grows keener with constant use.|Washington Irving|Rip Van Winkle|wisdom
Freedom is always the freedom of the one who thinks differently.|Rosa Luxemburg|The Russian Revolution|courage
England expects that every man will do his duty.|Horatio Nelson|Signal at Trafalgar, 1805|courage
Facts are stubborn things.|John Adams|Defence in the Boston Massacre trial, 1770|wisdom
Remember the ladies.|Abigail Adams|Letter to John Adams, 1776|courage
These are the times that try men's souls.|Thomas Paine|The American Crisis|courage
Was this the face that launch'd a thousand ships?|Christopher Marlowe|Doctor Faustus|love
`
  .trim()
  .split('\n')
  .map((line, i) => {
    const [text, author, work, topic] = line.split('|');
    return { id: `b${i}`, text, author, work, topic };
  });

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/** @type {(sel: string) => any[]} */
const queryAll = (sel) => [...document.querySelectorAll(sel)];
const TOPICS = [...new Set(QUOTES.map((q) => q.topic))].sort();
const MAX_MINE = 200;
const MAX_FAVS = 500;

const load = async (key) => /** @type {any} */ (await dash.storage.get(key).catch(() => undefined));
const savedFavs = await load('favs');
const favs = new Set(Array.isArray(savedFavs) ? savedFavs.map(String) : []);
const savedMine = await load('mine');
let mine = (Array.isArray(savedMine) ? savedMine : []).filter(
  (q) => q && typeof q.text === 'string',
);
let history = (await load('history')) ?? {};
if (typeof history !== 'object' || Array.isArray(history)) history = {};

let tab = 'today';
let topic = 'any';
let shown = null; // the quote on the Today tab
let isDaily = true;

const dayKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));

function all() {
  return [...QUOTES, ...mine.map((q) => ({ ...q, work: 'Added by you', topic: 'mine' }))];
}

function pool() {
  const withMine = dash.props.includeMine !== false;
  if (topic === 'mine') return all().filter((q) => q.topic === 'mine');
  if (topic !== 'any') return QUOTES.filter((q) => q.topic === topic);
  return withMine ? all() : QUOTES;
}

function daily(date) {
  const list = pool();
  if (list.length === 0) return null;
  const day = Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000,
  );
  let step = 61;
  while (gcd(step, list.length) !== 1) step += 1;
  return list[(day * step) % list.length];
}

const timers = {};
function save(key, value) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function remember(q) {
  const key = dayKey(new Date());
  if (history[key] === q.id) return;
  history[key] = q.id;
  const keep = Object.keys(history).sort().slice(-60);
  history = Object.fromEntries(keep.map((k) => [k, history[k]]));
  save('history', history);
}

function toggleFav(q) {
  if (favs.has(q.id)) favs.delete(q.id);
  else if (favs.size >= MAX_FAVS) return say(`You can keep ${MAX_FAVS} favourites.`);
  else favs.add(q.id);
  save('favs', [...favs]);
  render();
}

function renderToday() {
  const q = shown;
  $('text').textContent = q ? q.text : 'No quotes for this topic yet.';
  $('author').textContent = q ? q.author : '';
  $('work').textContent = q ? q.work : '';
  $('fav').hidden = !q;
  if (q) {
    const on = favs.has(q.id);
    $('fav').setAttribute('aria-pressed', String(on));
    $('fav').textContent = on ? '♥ Favourite' : '♡ Favourite';
  }
  $('back').hidden = isDaily;
  $('label').textContent = isDaily
    ? new Date().toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' })
    : 'Another quote';
}

function row(q, extra, action, label) {
  const li = document.createElement('li');
  const text = document.createElement('p');
  text.className = 'q';
  text.textContent = `“${q.text}”`;
  const by = document.createElement('p');
  by.className = 'by';
  by.textContent = `${extra ? `${extra} · ` : ''}${q.author}${q.work ? `, ${q.work}` : ''}`;
  li.append(text, by);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'small';
    b.textContent = label;
    b.setAttribute('aria-label', `${label}: ${q.text.slice(0, 40)}`);
    b.addEventListener('click', action);
    li.append(b);
  }
  return li;
}

function empty(list, text) {
  if (list.children.length) return;
  const li = document.createElement('li');
  li.className = 'none';
  li.textContent = text;
  list.append(li);
}

function render() {
  for (const b of queryAll('[data-tab]'))
    b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const v of queryAll('.view')) v.hidden = v.id !== tab;
  $('topic').value = topic;
  renderToday();
  const byId = new Map(all().map((q) => [q.id, q]));
  $('favlist').replaceChildren(
    ...[...favs]
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((q) => row(q, '', () => toggleFav(q), 'Remove')),
  );
  empty($('favlist'), 'Tap ♡ on a quote to keep it here.');
  $('minelist').replaceChildren(
    ...mine.map((q) =>
      row(
        { ...q, work: '' },
        '',
        () => {
          mine = mine.filter((m) => m.id !== q.id);
          favs.delete(q.id);
          save('mine', mine);
          save('favs', [...favs]);
          render();
        },
        'Delete',
      ),
    ),
  );
  empty($('minelist'), 'Add quotes you like; they join the daily rotation.');
  const days = Object.keys(history).sort().reverse().slice(0, 30);
  $('histlist').replaceChildren(
    ...days
      .map((d) => [d, byId.get(history[d])])
      .filter(([, q]) => q)
      .map(([d, q]) =>
        row(
          q,
          new Date(`${d}T12:00:00`).toLocaleDateString('en', { day: 'numeric', month: 'short' }),
          null,
          '',
        ),
      ),
  );
  empty($('histlist'), 'The quotes of the days you open this pane appear here.');
  $('favcount').textContent = favs.size ? `· ${favs.size}` : '';
}

function showDaily() {
  shown = daily(new Date());
  isDaily = true;
  if (shown) remember(shown);
  render();
}

for (const b of queryAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = b.dataset.tab;
    say('');
    render();
  });
$('topic').replaceChildren(
  ...['any', ...TOPICS, 'mine'].map((t) => {
    const o = document.createElement('option');
    o.value = t;
    o.textContent =
      t === 'any'
        ? 'All topics'
        : t === 'mine'
          ? 'My quotes'
          : `${t[0].toUpperCase()}${t.slice(1)}`;
    return o;
  }),
);
$('topic').addEventListener('change', () => {
  topic = $('topic').value;
  showDaily();
});
$('fav').addEventListener('click', () => {
  if (shown) toggleFav(shown);
});
$('another').addEventListener('click', () => {
  const list = pool().filter((q) => q !== shown);
  if (list.length === 0) return;
  shown = list[Math.floor(Math.random() * list.length)];
  isDaily = false;
  render();
});
$('back').addEventListener('click', showDaily);
$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('newtext').value.trim().replace(/\s+/g, ' ');
  const author = $('newauthor').value.trim() || 'Unknown';
  if (text.length < 3) return say('Write the quote first.');
  if (mine.length >= MAX_MINE) return say(`You can add ${MAX_MINE} quotes.`);
  mine.push({ id: `m${Date.now()}`, text: text.slice(0, 400), author: author.slice(0, 80) });
  save('mine', mine);
  $('newtext').value = '';
  $('newauthor').value = '';
  say('Added.');
  render();
});

topic = ['any', 'mine', ...TOPICS].includes(String(dash.props.topic))
  ? String(dash.props.topic)
  : 'any';
showDaily();
dash.onProps((props) => {
  if (['any', 'mine', ...TOPICS].includes(String(props.topic))) topic = String(props.topic);
  showDaily();
});
// Turn to the next quote at local midnight.
(function midnight() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(24, 0, 5, 0);
  setTimeout(() => {
    if (isDaily) showDaily();
    midnight();
  }, next.getTime() - now.getTime());
})();
