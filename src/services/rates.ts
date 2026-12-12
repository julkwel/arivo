import { Platform } from 'react-native';
import { parseMcb, type BankRates } from '../domain/bank';
import { parseCurrencyApi, parseErApi, type RateTable } from '../domain/fx';

/**
 * Providers, tried in order. open.er-api.com (ExchangeRate-API's free tier): no key,
 * MGA supported, updated daily. Fallback: fawazahmed0/currency-api, also keyless and
 * with MGA, served by two CDNs.
 */
const PROVIDERS: {
  url: string;
  parse: (json: unknown, fetchedAt: string) => RateTable;
}[] = [
  { url: 'https://open.er-api.com/v6/latest/USD', parse: parseErApi },
  {
    url: 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json',
    parse: parseCurrencyApi,
  },
  {
    url: 'https://latest.currency-api.pages.dev/v1/currencies/usd.min.json',
    parse: parseCurrencyApi,
  },
];

const TIMEOUT_MS = 10_000;

async function getJSON(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Downloads the latest rates from the first provider that answers with valid data. */
export async function downloadRates(): Promise<RateTable> {
  let lastError: unknown;
  for (const p of PROVIDERS) {
    try {
      return p.parse(await getJSON(p.url), new Date().toISOString());
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('no rate provider answered');
}

/**
 * Market rates published on a past day (currency-api keeps one file per day since
 * March 2024). MCB only publishes today's rates, so its history is what the app saved.
 */
export async function downloadRatesOn(date: string): Promise<RateTable> {
  const urls = [
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/usd.min.json`,
    `https://${date}.currency-api.pages.dev/v1/currencies/usd.min.json`,
  ];
  let lastError: unknown;
  for (const url of urls) {
    try {
      const table = parseCurrencyApi(await getJSON(url), new Date().toISOString());
      if (table.date !== date) throw new Error(`rates of ${table.date} instead of ${date}`);
      // A past file never changes: it was in force on its own day only.
      return { ...table, fetchedAt: `${date}T12:00:00.000Z` };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('no historical rates');
}

// mcb.mg does not allow other sites (CORS): the web app goes through the Apache proxy of the vhost.
const MCB_URL = Platform.OS === 'web' ? '/app/mcb-rates' : 'https://mcb.mg/webapi/mcb/getforexRate';

/** Counter rates of MCB Madagascar (buy/sell in Ariary); `_` defeats caches. */
export async function downloadMcbRates(): Promise<BankRates> {
  return parseMcb(await getJSON(`${MCB_URL}?c=MGA&_=${Date.now()}`), new Date().toISOString());
}
