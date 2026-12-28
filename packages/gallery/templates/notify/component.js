// Template: notify the user's own channel. Each service has its own key slot, allowed on that
// service's host only, so a token can never travel to another service (LR-91). Dotpane sends no messages itself: to reach a phone or a
// team, the pane posts to the user's ntfy, Slack or Discord with their key (a secret slot, filled
// in by Dotpane's proxy, never seen by the pane). It sends once per change, not on every refresh:
// the last state is kept with dash.storage. dash.alert also keeps it under Alerts in Account.
// Adapt: what is watched, the limit, and the message. Webhook addresses with slashes in their
// secret part (Slack or Discord incoming webhooks) don't fit a URL placeholder; use the tokens.
const msg = document.getElementById('msg');

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

/** Posts `text` to the chosen channel with the user's key. Throws with a reason on failure. */
async function notify(channel, to, text) {
  if (channel === 'ntfy') {
    // The topic is the key: anyone who knows it can read it, so it stays a secret.
    const res = await dash.fetch('https://ntfy.sh/{{secrets.NTFY_TOPIC}}', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: text,
    });
    if (!res.ok) throw new Error(`ntfy answered ${String(res.status)}`);
    return;
  }
  if (!/^[A-Za-z0-9]{1,40}$/u.test(to)) throw new Error('set the channel id in settings');
  if (channel === 'Slack') {
    // Slack reads <, > and & as markup (<!channel> pings everyone): escape them.
    const safe = text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');
    const res = await dash.fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.SLACK_TOKEN}}',
        'content-type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({ channel: to, text: safe }),
    });
    const data = /** @type {any} */ (await res.json());
    if (data?.ok !== true) throw new Error(`Slack said ${String(data?.error ?? res.status)}`);
    return;
  }
  // Discord: no @everyone or other pings from the text.
  const res = await dash.fetch(`https://discord.com/api/v10/channels/${to}/messages`, {
    method: 'POST',
    headers: { authorization: 'Bot {{secrets.DISCORD_TOKEN}}', 'content-type': 'application/json' },
    body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),
  });
  if (!res.ok) throw new Error(`Discord answered ${String(res.status)}`);
}

async function load() {
  msg.hidden = true;
  const coin = String(dash.props.coin ?? '')
    .trim()
    .toLowerCase();
  const below = Number(dash.props.below);
  const channel = String(dash.props.channel ?? 'ntfy');
  const to = String(dash.props.to ?? '').trim();
  if (!/^[a-z0-9-]{1,64}$/u.test(coin)) return show('Set a CoinGecko coin id in settings.');
  if (!Number.isFinite(below)) return show('Set a limit in settings.');
  document.getElementById('label').textContent = coin;
  document.getElementById('limit').textContent =
    `Tells ${channel} below $${below.toLocaleString()}`;
  let price;
  try {
    const res = await dash.fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${coin}&vs_currencies=usd`,
      { cache: 60 },
    );
    if (!res.ok) return show(`CoinGecko answered ${String(res.status)}.`);
    price = Number(/** @type {any} */ (await res.json())?.[coin]?.usd);
  } catch (err) {
    return show(`Could not reach CoinGecko (${String(err.code ?? 'bad answer')}).`);
  }
  if (!Number.isFinite(price)) return show(`No price for “${coin}”.`);
  document.getElementById('value').textContent = `$${price.toLocaleString()}`;

  // Once per change: only when it goes from above the limit to below it.
  const state = price < below ? 'below' : 'above';
  document.getElementById('state').textContent = state === 'below' ? 'Below the limit' : '';
  const last = await dash.storage.get('state');
  if (state === last) return;
  await dash.storage.set('state', state);
  if (state !== 'below') return;
  const text = `${coin} is $${price.toLocaleString()}, below your $${below.toLocaleString()} limit.`;
  await dash.alert({
    title: `${coin} dropped below $${below.toLocaleString()}`,
    key: `${coin}-below`,
  });
  try {
    await notify(channel, to, text);
  } catch (err) {
    if (err?.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your key in the pane settings.');
    show(`Not sent: ${err instanceof Error ? err.message : String(err?.code ?? err)}.`);
    // Try again on the next refresh: store "above" so the next "below" sends.
    await dash.storage.set('state', 'above');
  }
}

dash.refresh(300, load);
dash.onProps(load);
