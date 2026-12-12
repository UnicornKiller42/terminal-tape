import assert from "node:assert/strict";
import test from "node:test";
import {
  CRYPTO_PAIRS,
  FX_CODES,
  convert,
  crossPrice,
  crossSource,
  deltaArrow,
  emptyTrack,
  formatCross,
  formatRate,
  frameLine,
  localClock,
  parseCoinbaseSpot,
  parseFrankfurterLatest,
  parseFrankfurterSeries,
  pollLabel,
  pushTick,
  rateRows,
  shiftDay,
  sparkline,
  tapeText,
  utcDay,
} from "../src/logic.ts";

test("sparkline maps the low tick to the low block and the high tick to the high block", () => {
  assert.equal(sparkline([]), "");
  assert.equal(sparkline([4, 4, 4]), "▅▅▅");
  assert.equal(sparkline([0, 1, 2, 3, 4, 5, 6, 7]), "▁▂▃▄▅▆▇█");
  assert.equal(sparkline([7, 0]), "█▁");
});

test("session track keeps the exact amount text and session extremes", () => {
  const first = pushTick(emptyTrack(), "100.10", 100.1);
  assert.equal(first.prev, null);
  assert.equal(first.lastText, "100.10");
  assert.equal(first.highText, "100.10");
  assert.equal(first.lowText, "100.10");
  assert.equal(deltaArrow(first.prev, first.last), "=");

  const up = pushTick(first, "101.00", 101);
  assert.equal(up.prev, 100.1);
  assert.equal(up.highText, "101.00");
  assert.equal(up.lowText, "100.10");
  assert.equal(deltaArrow(up.prev, up.last), "▲");

  const down = pushTick(up, "99.50", 99.5);
  assert.equal(down.highText, "101.00");
  assert.equal(down.lowText, "99.50");
  assert.equal(down.lastText, "99.50");
  assert.equal(deltaArrow(down.prev, down.last), "▼");

  const flat = pushTick(down, "99.50", 99.5);
  assert.equal(flat.lowText, "99.50");
  assert.equal(deltaArrow(flat.prev, flat.last), "=");
});

test("sparkline history drops ticks older than the window", () => {
  let track = emptyTrack();
  for (let i = 0; i < 30; i += 1) track = pushTick(track, String(i), i);
  assert.equal(track.ticks.length, 24);
  assert.equal(track.ticks[0], 6);
  assert.equal(track.ticks[23], 29);
});

test("coinbase parser keeps the amount string and rejects a bad payload", () => {
  const quote = parseCoinbaseSpot("BTC-USD", {
    data: { amount: "46874.405", base: "BTC", currency: "USD" },
  });
  assert.equal(quote.amount, "46874.405");
  assert.equal(quote.value, 46874.405);
  assert.equal(quote.base, "BTC");
  assert.equal(quote.currency, "USD");

  assert.throws(
    () => parseCoinbaseSpot("BTC-USD", { data: { base: "BTC", currency: "USD" } }),
    /BTC-USD BAD PAYLOAD/,
  );
  assert.throws(
    () =>
      parseCoinbaseSpot("BTC-USD", {
        data: { amount: "1", base: "ETH", currency: "USD" },
      }),
    /BTC-USD PAIR MISMATCH/,
  );
  assert.throws(
    () => parseCoinbaseSpot("BTC-USD", { data: { amount: "0", base: "BTC", currency: "USD" } }),
    /BTC-USD BAD PAYLOAD/,
  );
});

test("frankfurter latest parser exposes the ECB date and does not fill missing codes", () => {
  const board = parseFrankfurterLatest({
    amount: 1,
    base: "EUR",
    date: "2026-12-10",
    rates: { USD: 1.0855, JPY: 174.98, GBP: 0.83418 },
  });
  assert.equal(board.date, "2026-12-10");
  assert.equal(board.base, "EUR");
  assert.equal(board.rates.USD, 1.0855);

  const rows = rateRows(board.base, board.rates, FX_CODES);
  const usd = rows.find((row) => row.code === "USD");
  const eur = rows.find((row) => row.code === "EUR");
  const sek = rows.find((row) => row.code === "SEK");
  assert.equal(usd?.text, "1.0855");
  assert.equal(eur?.text, "1");
  assert.equal(eur?.rate, 1);
  assert.equal(sek?.text, "—");
  assert.equal(sek?.rate, null);

  assert.throws(() => parseFrankfurterLatest({ base: "EUR", rates: { USD: 1 } }), /BAD PAYLOAD/);
});

test("converter uses published rates and withholds a result when a code is missing", () => {
  const rates = { USD: 1.0855, JPY: 174.98, GBP: 0.83418 };
  assert.equal(convert(100, "USD", "EUR", "EUR", rates), 100 / 1.0855);
  assert.equal(convert(10, "GBP", "USD", "EUR", rates), (10 / 0.83418) * 1.0855);
  assert.equal(convert(5, "USD", "USD", "EUR", rates), 5);
  assert.equal(convert(5, "USD", "SEK", "EUR", rates), null);
  assert.equal(convert(5, "USD", "JPY", "EUR", { ...rates, JPY: 0 }), null);
  assert.equal(formatRate(1.0855), "1.0855");
  assert.equal(formatRate(174.98), "174.98");
  assert.equal(formatRate(1), "1");
});

test("series parser keeps response dates and only real prints", () => {
  const series = parseFrankfurterSeries(
    {
      amount: 1,
      base: "EUR",
      start_date: "2026-11-11",
      end_date: "2026-12-10",
      rates: {
        "2026-11-12": { USD: 1.1081 },
        "2026-11-11": { USD: 1.1127 },
        "2026-11-13": { GBP: 0.87 },
      },
    },
    "USD",
  );
  assert.deepEqual(series.values, [1.1127, 1.1081]);
  assert.equal(series.start, "2026-11-11");
  assert.equal(series.end, "2026-12-10");
  assert.throws(
    () => parseFrankfurterSeries({ base: "EUR", start_date: "2026-11-11", end_date: "2026-12-10", rates: {} }, "USD"),
    /SERIES EMPTY/,
  );
});

test("tape and frame stay empty of invented prices", () => {
  assert.equal(
    tapeText([
      { label: "BTC-USD", text: "46874.405", arrow: "▲" },
      { label: "ETH-USD", text: null, arrow: null },
      { label: "EUR/USD", text: "1.0855", arrow: "=" },
    ]),
    "BTC-USD 46874.405 ▲   │   ETH-USD —   │   EUR/USD 1.0855 =",
  );
  const line = frameLine(24, "TAPE", "LIVE", "top");
  assert.equal(line.length, 24);
  assert.equal(line.startsWith("┌"), true);
  assert.equal(line.endsWith("┐"), true);
  assert.equal(line.includes("TAPE"), true);
  assert.equal(line.includes("LIVE"), true);
  assert.equal(frameLine(10, "", "", "bottom"), "└────────┘");
  const narrow = frameLine(40, "FX BOARD · FRANKFURTER", "ECB 2026-12-10", "top");
  assert.equal(narrow.length, 40);
  assert.equal(narrow.endsWith("┐"), true);
  assert.equal(narrow.includes("FX BOARD · FRANKFURTER"), true);
  assert.equal(narrow.includes("ECB"), false);
  assert.equal(pollLabel(false, 7), "POLL 00:07");
  assert.equal(pollLabel(true, 7), "PAUSED");
});

test("date helpers use UTC calendar days", () => {
  assert.equal(shiftDay("2026-12-11", -30), "2026-11-11");
  assert.equal(utcDay(new Date(Date.UTC(2026, 11, 11, 23, 30, 0))), "2026-12-11");
  const local = new Date(2026, 11, 11, 14, 2, 8);
  assert.equal(localClock(local), "FRI 11 DEC 2026  14:02:08");
});

test("cross price multiplies the coinbase usd spot by the frankfurter usd rate", () => {
  const rates = { USD: 1.0855, JPY: 174.42, GBP: 0.83505 };
  const jpyPerUsd = convert(1, "USD", "JPY", "EUR", rates);
  assert.equal(jpyPerUsd, (1 / 1.0855) * 174.42);
  const btc = crossPrice("BTC", 47620.435, "JPY", "EUR", rates);
  assert.equal(btc.pair, "BTC-JPY");
  assert.equal(btc.spotPair, "BTC-USD");
  assert.equal(btc.rate, jpyPerUsd);
  assert.equal(btc.price, 47620.435 * jpyPerUsd);
  assert.equal(btc.text, formatCross(47620.435 * jpyPerUsd));
  assert.equal(btc.rateText, formatRate(jpyPerUsd));
  assert.equal(crossSource("JPY", btc.rate), `COINBASE BTC-USD / ETH-USD × FRANKFURTER USD/JPY ${formatRate(jpyPerUsd)}`);

  const eth = crossPrice("ETH", 3125.5, "JPY", "EUR", rates);
  assert.equal(eth.pair, "ETH-JPY");
  assert.equal(eth.price, 3125.5 * jpyPerUsd);

  const usd = crossPrice("BTC", 47620.435, "USD", "EUR", rates);
  assert.equal(usd.pair, "BTC-USD");
  assert.equal(usd.price, 47620.435);
  assert.equal(usd.rate, 1);

  const direct = crossPrice("ETH", 100, "GBP", "USD", { GBP: 0.79, JPY: 150 });
  assert.equal(direct.price, 79);
  assert.equal(direct.pair, "ETH-GBP");

  const viaBase = crossPrice("BTC", 100, "EUR", "EUR", { USD: 1.25, JPY: 150 });
  assert.equal(viaBase.price, 80);

  assert.equal(crossPrice("BTC", 47620.435, "SEK", "EUR", rates).price, null);
  assert.equal(crossPrice("BTC", 47620.435, "SEK", "EUR", rates).text, "—");
  assert.equal(crossPrice("BTC", null, "GBP", "EUR", rates).price, null);
  assert.equal(crossPrice("ETH", 0, "JPY", "EUR", rates).text, "—");
  assert.equal(crossSource("CAD", null), "COINBASE BTC-USD / ETH-USD × FRANKFURTER USD/CAD —");
});

test("tracked pairs are the public board", () => {
  assert.deepEqual(CRYPTO_PAIRS, ["BTC-USD", "ETH-USD", "BTC-EUR", "ETH-EUR"]);
  assert.deepEqual(FX_CODES, ["USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "SEK", "NOK", "PLN"]);
});
