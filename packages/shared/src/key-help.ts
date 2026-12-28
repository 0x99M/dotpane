// Where to find a key at its service (OQ-116, screen 14): one sentence under "Your <service>
// key" when a key is added in the app. Written by hand, so only for the services the Gallery's
// panes use most, the ones the dialog shows first (the owner, 2026-11-24), and Todoist, which the
// drawing has. A service without a sentence shows none. Each was checked against the service's
// own pages on 2026-11-24. It lives here, not in the app, so the Gallery's own tests can hold it
// to the catalogue: TC-GL-026 fails when a name here is no longer a service there.
const WHERE: Readonly<Record<string, string>> = {
  GitHub:
    'in GitHub, open Settings → Developer settings → Personal access tokens → Fine-grained tokens, and generate one with the access the pane names.',
  Finnhub: 'sign in at finnhub.io and open the Dashboard: the key is under “API Key”.',
  Stripe:
    'in the Stripe Dashboard, open Developers → API keys and create a restricted key that can read what the pane shows.',
  GitLab:
    'in GitLab, choose your avatar → Edit profile → Access tokens, and add a token with the scope the pane names.',
  'Alpha Vantage': 'claim a free key at alphavantage.co/support/#api-key.',
  'api.data.gov': 'sign up at api.data.gov/signup: the key arrives by email.',
  Cloudflare:
    'in the Cloudflare dashboard, open My Profile → API Tokens and create a token that can read what the pane shows.',
  CoinGecko:
    'sign in to CoinGecko, open the Developer Dashboard and choose “+ Add New Key” for a Demo key.',
  Etherscan: 'sign in at etherscan.io, open your API Keys (etherscan.io/myapikey) and choose Add.',
  Todoist: 'in Todoist, open Settings → Integrations → Developer and copy the API token.',
};

/** The services that have a sentence. */
export const KEY_HELP_SERVICES: readonly string[] = Object.keys(WHERE);

/** "in Todoist, open Settings → …", or undefined for a service without a sentence. */
export const whereToFindKey = (service: string): string | undefined => WHERE[service];
