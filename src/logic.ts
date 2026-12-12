export const CRYPTO_PAIRS = ["BTC-USD", "ETH-USD", "BTC-EUR", "ETH-EUR"] as const;

export const FX_CODES = ["USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "SEK", "NOK", "PLN"] as const;

export const FX_BASES = ["EUR", "USD", "GBP", "JPY", "CHF"] as const;

export const TAPE_FX: ReadonlyArray<readonly [string, string]> = [
  ["EUR", "USD"],
  ["USD", "JPY"],
  ["GBP", "USD"],
  ["USD", "CHF"],
  ["AUD", "USD"],
  ["USD", "CAD"],
  ["EUR", "GBP"],
  ["EUR", "JPY"],
];

export const SPARK_LIMIT = 24;

const SPARK = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"] as const;
const WEEK = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;
const MONTH = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const AMOUNT = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

export type SpotQuote = {
  pair: string;
  amount: string;
  value: number;
  base: string;
  currency: string;
};

export type FxBoard = {
  base: string;
  date: string;
  rates: Record<string, number>;
};

export type FxSeries = {
  base: string;
  start: string;
  end: string;
  values: number[];
};

export type TickTrack = {
  lastText: string | null;
  last: number | null;
  prev: number | null;
  highText: string | null;
  high: number | null;
  lowText: string | null;
  low: number | null;
  ticks: number[];
};

export type TapeItem = {
  label: string;
  text: string | null;
  arrow: "▲" | "▼" | "=" | null;
};

export type RateRow = {
  code: string;
  rate: number | null;
  text: string;
  base: boolean;
};

export function sparkline(values: readonly number[]): string {
  if (values.length === 0) return "";
  let min = values[0] ?? 0;
  let max = values[0] ?? 0;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (min === max) return "▅".repeat(values.length);
  const span = max - min;
  return values
    .map((value) => {
      const index = Math.round(((value - min) / span) * (SPARK.length - 1));
      return SPARK[Math.min(SPARK.length - 1, Math.max(0, index))];
    })
    .join("");
}

export function emptyTrack(): TickTrack {
  return {
    lastText: null,
    last: null,
    prev: null,
    highText: null,
    high: null,
    lowText: null,
    low: null,
    ticks: [],
  };
}

export function pushTick(track: TickTrack, text: string, value: number): TickTrack {
  const ticks = track.ticks.concat(value).slice(-SPARK_LIMIT);
  let high = track.high;
  let highText = track.highText;
  let low = track.low;
  let lowText = track.lowText;
  if (high === null || value > high) {
    high = value;
    highText = text;
  }
  if (low === null || value < low) {
    low = value;
    lowText = text;
  }
  return {
    lastText: text,
    last: value,
    prev: track.last,
    highText,
    high,
    lowText,
    low,
    ticks,
  };
}

export function deltaArrow(prev: number | null, next: number | null): "▲" | "▼" | "=" {
  if (prev === null || next === null) return "=";
  if (next > prev) return "▲";
  if (next < prev) return "▼";
  return "=";
}

export function parseCoinbaseSpot(pair: string, body: unknown): SpotQuote {
  const parts = pair.split("-");
  const base = parts[0] ?? "";
  const currency = parts[1] ?? "";
  if (parts.length !== 2 || base === "" || currency === "") {
    throw new Error(`${pair} BAD PAYLOAD`);
  }
  if (!body || typeof body !== "object") throw new Error(`${pair} BAD PAYLOAD`);
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== "object") throw new Error(`${pair} BAD PAYLOAD`);
  const rec = data as { amount?: unknown; base?: unknown; currency?: unknown };
  if (typeof rec.amount !== "string" || !AMOUNT.test(rec.amount)) {
    throw new Error(`${pair} BAD PAYLOAD`);
  }
  const value = Number(rec.amount);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${pair} BAD PAYLOAD`);
  if (rec.base !== base || rec.currency !== currency) throw new Error(`${pair} PAIR MISMATCH`);
  return { pair, amount: rec.amount, value, base, currency };
}

export function parseFrankfurterLatest(body: unknown): FxBoard {
  if (!body || typeof body !== "object") throw new Error("FRANKFURTER BAD PAYLOAD");
  const rec = body as { base?: unknown; date?: unknown; rates?: unknown };
  if (typeof rec.base !== "string" || typeof rec.date !== "string" || !DAY.test(rec.date)) {
    throw new Error("FRANKFURTER BAD PAYLOAD");
  }
  if (!rec.rates || typeof rec.rates !== "object") throw new Error("FRANKFURTER BAD PAYLOAD");
  const rates: Record<string, number> = {};
  for (const [code, raw] of Object.entries(rec.rates as Record<string, unknown>)) {
    if (!/^[A-Z]{3}$/.test(code)) continue;
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    rates[code] = raw;
  }
  if (Object.keys(rates).length === 0) throw new Error("FRANKFURTER BAD PAYLOAD");
  return { base: rec.base, date: rec.date, rates };
}

export function parseFrankfurterSeries(body: unknown, quote: string): FxSeries {
  if (!body || typeof body !== "object") throw new Error("SERIES BAD PAYLOAD");
  const rec = body as { base?: unknown; start_date?: unknown; end_date?: unknown; rates?: unknown };
  if (
    typeof rec.base !== "string" ||
    typeof rec.start_date !== "string" ||
    typeof rec.end_date !== "string" ||
    !DAY.test(rec.start_date) ||
    !DAY.test(rec.end_date) ||
    !rec.rates ||
    typeof rec.rates !== "object"
  ) {
    throw new Error("SERIES BAD PAYLOAD");
  }
  const values: number[] = [];
  const days = Object.keys(rec.rates as Record<string, unknown>)
    .filter((day) => DAY.test(day))
    .sort();
  for (const day of days) {
    const row = (rec.rates as Record<string, unknown>)[day];
    if (!row || typeof row !== "object") continue;
    const raw = (row as Record<string, unknown>)[quote];
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    values.push(raw);
  }
  if (values.length === 0) throw new Error("SERIES EMPTY");
  return { base: rec.base, start: rec.start_date, end: rec.end_date, values };
}

export function formatRate(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(6);
  if (!fixed.includes(".")) return fixed;
  return fixed.replace(/0+$/, "").replace(/\.$/, "");
}

export function formatCross(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return value.toFixed(2);
}

export type CrossPrice = {
  pair: string;
  spotPair: string;
  price: number | null;
  text: string;
  rate: number | null;
  rateText: string;
};

export function crossPrice(
  asset: string,
  spotUsd: number | null,
  currency: string,
  fxBase: string,
  rates: Record<string, number>,
): CrossPrice {
  const pair = `${asset}-${currency}`;
  const spotPair = `${asset}-USD`;
  const rate = convert(1, "USD", currency, fxBase, rates);
  const rateText = rate === null ? "—" : formatRate(rate);
  if (spotUsd === null || !Number.isFinite(spotUsd) || spotUsd <= 0 || rate === null) {
    return { pair, spotPair, price: null, text: "—", rate, rateText };
  }
  const price = spotUsd * rate;
  return { pair, spotPair, price, text: formatCross(price), rate, rateText };
}

export function crossSource(currency: string, rate: number | null): string {
  const rateText = rate === null ? "—" : formatRate(rate);
  return `COINBASE BTC-USD / ETH-USD × FRANKFURTER USD/${currency} ${rateText}`;
}

export function rateRows(base: string, rates: Record<string, number>, codes: readonly string[]): RateRow[] {
  return codes.map((code) => {
    if (code === base) return { code, rate: 1, text: "1", base: true };
    const rate = rates[code];
    if (typeof rate !== "number" || !Number.isFinite(rate)) {
      return { code, rate: null, text: "—", base: false };
    }
    return { code, rate, text: formatRate(rate), base: false };
  });
}

export function convert(
  amount: number,
  from: string,
  to: string,
  base: string,
  rates: Record<string, number>,
): number | null {
  if (!Number.isFinite(amount)) return null;
  const fromRate = from === base ? 1 : rates[from];
  const toRate = to === base ? 1 : rates[to];
  if (typeof fromRate !== "number" || typeof toRate !== "number") return null;
  if (!Number.isFinite(fromRate) || !Number.isFinite(toRate) || fromRate === 0 || toRate === 0) return null;
  return (amount / fromRate) * toRate;
}

export function tapeText(items: readonly TapeItem[]): string {
  if (items.length === 0) return "WAITING FOR QUOTES";
  return items
    .map((item) => {
      if (item.text === null) return `${item.label} —`;
      return `${item.label} ${item.text} ${item.arrow ?? "="}`;
    })
    .join("   │   ");
}

export function frameLine(width: number, title: string, right: string, edge: "top" | "bottom"): string {
  const capL = edge === "top" ? "┌" : "└";
  const capR = edge === "top" ? "┐" : "┘";
  const size = width < 2 ? 2 : width;
  const inner = size - 2;
  if (edge === "bottom" || (title === "" && right === "")) {
    return capL + "─".repeat(inner) + capR;
  }
  const left = title ? ` ${title} ` : "";
  const rightPart = right ? ` ${right} ` : "";
  if (rightPart !== "" && left.length + rightPart.length < inner) {
    return capL + left + "─".repeat(inner - left.length - rightPart.length) + rightPart + capR;
  }
  if (left.length < inner) {
    return capL + left + "─".repeat(inner - left.length) + capR;
  }
  const cut = left.slice(0, Math.max(0, inner - 1));
  return capL + cut + "─".repeat(inner - cut.length) + capR;
}

export function pollLabel(paused: boolean, seconds: number): string {
  if (paused) return "PAUSED";
  const whole = Math.max(0, Math.floor(seconds));
  const mm = Math.floor(whole / 60);
  const ss = whole % 60;
  return `POLL ${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function shiftDay(iso: string, days: number): string {
  const match = DAY.exec(iso);
  if (!match) throw new Error("BAD DATE");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return utcDay(date);
}

export function localClock(date: Date): string {
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${WEEK[date.getDay()]} ${dd} ${MONTH[date.getMonth()]} ${date.getFullYear()}  ${hh}:${mm}:${ss}`;
}
