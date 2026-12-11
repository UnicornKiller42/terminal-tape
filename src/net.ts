import {
  parseCoinbaseSpot,
  parseFrankfurterLatest,
  parseFrankfurterSeries,
  type FxBoard,
  type FxSeries,
  type SpotQuote,
} from "./logic.js";

export type SpotHit = SpotQuote & { lastModified: string | null };

export function coinbaseSpotUrl(pair: string): string {
  return `https://api.coinbase.com/v2/prices/${pair}/spot`;
}

export function frankfurterLatestUrl(base: string): string {
  return `https://api.frankfurter.dev/v1/latest?from=${encodeURIComponent(base)}`;
}

export function frankfurterSeriesUrl(base: string, quote: string, start: string, end: string): string {
  return `https://api.frankfurter.dev/v1/${start}..${end}?from=${encodeURIComponent(base)}&to=${encodeURIComponent(quote)}`;
}

async function readJson(res: Response, label: string): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new Error(`${label} BAD PAYLOAD`);
  }
}

export async function fetchSpot(pair: string): Promise<SpotHit> {
  let res: Response;
  try {
    res = await fetch(coinbaseSpotUrl(pair), { cache: "no-store" });
  } catch {
    throw new Error(`${pair} UNREACHABLE`);
  }
  if (!res.ok) throw new Error(`${pair} HTTP ${res.status}`);
  const lastModified = res.headers.get("last-modified");
  const quote = parseCoinbaseSpot(pair, await readJson(res, pair));
  return { ...quote, lastModified };
}

export async function fetchLatest(base: string): Promise<FxBoard> {
  let res: Response;
  try {
    res = await fetch(frankfurterLatestUrl(base), { cache: "no-store" });
  } catch {
    throw new Error("FRANKFURTER UNREACHABLE");
  }
  if (!res.ok) throw new Error(`FRANKFURTER HTTP ${res.status}`);
  const board = parseFrankfurterLatest(await readJson(res, "FRANKFURTER"));
  if (board.base !== base) throw new Error("FRANKFURTER BASE MISMATCH");
  return board;
}

export async function fetchSeries(base: string, quote: string, start: string, end: string): Promise<FxSeries> {
  let res: Response;
  try {
    res = await fetch(frankfurterSeriesUrl(base, quote, start, end), { cache: "no-store" });
  } catch {
    throw new Error("SERIES UNREACHABLE");
  }
  if (!res.ok) throw new Error(`SERIES HTTP ${res.status}`);
  const series = parseFrankfurterSeries(await readJson(res, "SERIES"), quote);
  if (series.base !== base) throw new Error("SERIES BASE MISMATCH");
  return series;
}
