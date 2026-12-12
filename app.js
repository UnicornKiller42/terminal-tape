"use strict";
(() => {
  // src/logic.ts
  var CRYPTO_PAIRS = ["BTC-USD", "ETH-USD", "BTC-EUR", "ETH-EUR"];
  var FX_CODES = ["USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "SEK", "NOK", "PLN"];
  var FX_BASES = ["EUR", "USD", "GBP", "JPY", "CHF"];
  var TAPE_FX = [
    ["EUR", "USD"],
    ["USD", "JPY"],
    ["GBP", "USD"],
    ["USD", "CHF"],
    ["AUD", "USD"],
    ["USD", "CAD"],
    ["EUR", "GBP"],
    ["EUR", "JPY"]
  ];
  var SPARK_LIMIT = 24;
  var SPARK = ["\u2581", "\u2582", "\u2583", "\u2584", "\u2585", "\u2586", "\u2587", "\u2588"];
  var WEEK = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  var MONTH = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  var DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
  var AMOUNT = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
  function sparkline(values) {
    if (values.length === 0) return "";
    let min = values[0] ?? 0;
    let max = values[0] ?? 0;
    for (const value of values) {
      if (value < min) min = value;
      if (value > max) max = value;
    }
    if (min === max) return "\u2585".repeat(values.length);
    const span = max - min;
    return values.map((value) => {
      const index = Math.round((value - min) / span * (SPARK.length - 1));
      return SPARK[Math.min(SPARK.length - 1, Math.max(0, index))];
    }).join("");
  }
  function emptyTrack() {
    return {
      lastText: null,
      last: null,
      prev: null,
      highText: null,
      high: null,
      lowText: null,
      low: null,
      ticks: []
    };
  }
  function pushTick(track, text, value) {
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
      ticks
    };
  }
  function deltaArrow(prev, next) {
    if (prev === null || next === null) return "=";
    if (next > prev) return "\u25B2";
    if (next < prev) return "\u25BC";
    return "=";
  }
  function parseCoinbaseSpot(pair, body) {
    const parts = pair.split("-");
    const base = parts[0] ?? "";
    const currency = parts[1] ?? "";
    if (parts.length !== 2 || base === "" || currency === "") {
      throw new Error(`${pair} BAD PAYLOAD`);
    }
    if (!body || typeof body !== "object") throw new Error(`${pair} BAD PAYLOAD`);
    const data = body.data;
    if (!data || typeof data !== "object") throw new Error(`${pair} BAD PAYLOAD`);
    const rec = data;
    if (typeof rec.amount !== "string" || !AMOUNT.test(rec.amount)) {
      throw new Error(`${pair} BAD PAYLOAD`);
    }
    const value = Number(rec.amount);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${pair} BAD PAYLOAD`);
    if (rec.base !== base || rec.currency !== currency) throw new Error(`${pair} PAIR MISMATCH`);
    return { pair, amount: rec.amount, value, base, currency };
  }
  function parseFrankfurterLatest(body) {
    if (!body || typeof body !== "object") throw new Error("FRANKFURTER BAD PAYLOAD");
    const rec = body;
    if (typeof rec.base !== "string" || typeof rec.date !== "string" || !DAY.test(rec.date)) {
      throw new Error("FRANKFURTER BAD PAYLOAD");
    }
    if (!rec.rates || typeof rec.rates !== "object") throw new Error("FRANKFURTER BAD PAYLOAD");
    const rates = {};
    for (const [code, raw] of Object.entries(rec.rates)) {
      if (!/^[A-Z]{3}$/.test(code)) continue;
      if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
      rates[code] = raw;
    }
    if (Object.keys(rates).length === 0) throw new Error("FRANKFURTER BAD PAYLOAD");
    return { base: rec.base, date: rec.date, rates };
  }
  function parseFrankfurterSeries(body, quote) {
    if (!body || typeof body !== "object") throw new Error("SERIES BAD PAYLOAD");
    const rec = body;
    if (typeof rec.base !== "string" || typeof rec.start_date !== "string" || typeof rec.end_date !== "string" || !DAY.test(rec.start_date) || !DAY.test(rec.end_date) || !rec.rates || typeof rec.rates !== "object") {
      throw new Error("SERIES BAD PAYLOAD");
    }
    const values = [];
    const days = Object.keys(rec.rates).filter((day) => DAY.test(day)).sort();
    for (const day of days) {
      const row = rec.rates[day];
      if (!row || typeof row !== "object") continue;
      const raw = row[quote];
      if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
      values.push(raw);
    }
    if (values.length === 0) throw new Error("SERIES EMPTY");
    return { base: rec.base, start: rec.start_date, end: rec.end_date, values };
  }
  function formatRate(value) {
    if (!Number.isFinite(value)) return "\u2014";
    const fixed = value.toFixed(6);
    if (!fixed.includes(".")) return fixed;
    return fixed.replace(/0+$/, "").replace(/\.$/, "");
  }
  function formatCross(value) {
    if (!Number.isFinite(value)) return "\u2014";
    return value.toFixed(2);
  }
  function crossPrice(asset, spotUsd, currency, fxBase2, rates) {
    const pair = `${asset}-${currency}`;
    const spotPair = `${asset}-USD`;
    const rate = convert(1, "USD", currency, fxBase2, rates);
    const rateText = rate === null ? "\u2014" : formatRate(rate);
    if (spotUsd === null || !Number.isFinite(spotUsd) || spotUsd <= 0 || rate === null) {
      return { pair, spotPair, price: null, text: "\u2014", rate, rateText };
    }
    const price = spotUsd * rate;
    return { pair, spotPair, price, text: formatCross(price), rate, rateText };
  }
  function crossSource(currency, rate) {
    const rateText = rate === null ? "\u2014" : formatRate(rate);
    return `COINBASE BTC-USD / ETH-USD \xD7 FRANKFURTER USD/${currency} ${rateText}`;
  }
  function rateRows(base, rates, codes) {
    return codes.map((code) => {
      if (code === base) return { code, rate: 1, text: "1", base: true };
      const rate = rates[code];
      if (typeof rate !== "number" || !Number.isFinite(rate)) {
        return { code, rate: null, text: "\u2014", base: false };
      }
      return { code, rate, text: formatRate(rate), base: false };
    });
  }
  function convert(amount, from, to, base, rates) {
    if (!Number.isFinite(amount)) return null;
    const fromRate = from === base ? 1 : rates[from];
    const toRate = to === base ? 1 : rates[to];
    if (typeof fromRate !== "number" || typeof toRate !== "number") return null;
    if (!Number.isFinite(fromRate) || !Number.isFinite(toRate) || fromRate === 0 || toRate === 0) return null;
    return amount / fromRate * toRate;
  }
  function tapeText(items) {
    if (items.length === 0) return "WAITING FOR QUOTES";
    return items.map((item) => {
      if (item.text === null) return `${item.label} \u2014`;
      return `${item.label} ${item.text} ${item.arrow ?? "="}`;
    }).join("   \u2502   ");
  }
  function frameLine(width, title, right, edge) {
    const capL = edge === "top" ? "\u250C" : "\u2514";
    const capR = edge === "top" ? "\u2510" : "\u2518";
    const size = width < 2 ? 2 : width;
    const inner = size - 2;
    if (edge === "bottom" || title === "" && right === "") {
      return capL + "\u2500".repeat(inner) + capR;
    }
    const left = title ? ` ${title} ` : "";
    const rightPart = right ? ` ${right} ` : "";
    if (rightPart !== "" && left.length + rightPart.length < inner) {
      return capL + left + "\u2500".repeat(inner - left.length - rightPart.length) + rightPart + capR;
    }
    if (left.length < inner) {
      return capL + left + "\u2500".repeat(inner - left.length) + capR;
    }
    const cut = left.slice(0, Math.max(0, inner - 1));
    return capL + cut + "\u2500".repeat(inner - cut.length) + capR;
  }
  function pollLabel(paused2, seconds) {
    if (paused2) return "PAUSED";
    const whole = Math.max(0, Math.floor(seconds));
    const mm = Math.floor(whole / 60);
    const ss = whole % 60;
    return `POLL ${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
  }
  function utcDay(date) {
    return date.toISOString().slice(0, 10);
  }
  function shiftDay(iso, days) {
    const match = DAY.exec(iso);
    if (!match) throw new Error("BAD DATE");
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    date.setUTCDate(date.getUTCDate() + days);
    return utcDay(date);
  }
  function localClock(date) {
    const dd = String(date.getDate()).padStart(2, "0");
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    const ss = String(date.getSeconds()).padStart(2, "0");
    return `${WEEK[date.getDay()]} ${dd} ${MONTH[date.getMonth()]} ${date.getFullYear()}  ${hh}:${mm}:${ss}`;
  }

  // src/net.ts
  function coinbaseSpotUrl(pair) {
    return `https://api.coinbase.com/v2/prices/${pair}/spot`;
  }
  function frankfurterLatestUrl(base) {
    return `https://api.frankfurter.dev/v1/latest?from=${encodeURIComponent(base)}`;
  }
  function frankfurterSeriesUrl(base, quote, start, end) {
    return `https://api.frankfurter.dev/v1/${start}..${end}?from=${encodeURIComponent(base)}&to=${encodeURIComponent(quote)}`;
  }
  async function readJson(res, label) {
    try {
      return await res.json();
    } catch {
      throw new Error(`${label} BAD PAYLOAD`);
    }
  }
  async function fetchSpot(pair) {
    let res;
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
  async function fetchLatest(base) {
    let res;
    try {
      res = await fetch(frankfurterLatestUrl(base), { cache: "no-store" });
    } catch {
      throw new Error("FRANKFURTER UNREACHABLE");
    }
    if (!res.ok) throw new Error(`FRANKFURTER HTTP ${res.status}`);
    const board2 = parseFrankfurterLatest(await readJson(res, "FRANKFURTER"));
    if (board2.base !== base) throw new Error("FRANKFURTER BASE MISMATCH");
    return board2;
  }
  async function fetchSeries(base, quote, start, end) {
    let res;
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

  // src/app.ts
  var tracks = new Map(CRYPTO_PAIRS.map((pair) => [pair, emptyTrack()]));
  var stamps = /* @__PURE__ */ new Map();
  var livePairs = /* @__PURE__ */ new Set();
  var rowArrow = /* @__PURE__ */ new Map();
  var crossView = /* @__PURE__ */ new Map();
  var prevCross = /* @__PURE__ */ new Map();
  var paused = false;
  var cryptoLeft = 10;
  var fxLeft = 60;
  var fxBase = "EUR";
  var fxQuote = "USD";
  var crossCode = "USD";
  var board = null;
  var eurBoard = null;
  var cryptoNote = "WAITING FOR COINBASE";
  var cryptoKind = "bad";
  var fxNote = "WAITING FOR FRANKFURTER";
  var fxKind = "bad";
  var seriesNote = "30D WAITING";
  var seriesSpark = "";
  var seriesRange = "";
  var cryptoToken = 0;
  var fxToken = 0;
  var seriesToken = 0;
  var tapeCache = "";
  function byId(id) {
    const node = document.getElementById(id);
    if (!node) throw new Error(`missing #${id}`);
    return node;
  }
  function tone(arrow) {
    if (arrow === "\u25B2") return "up";
    if (arrow === "\u25BC") return "down";
    return "flat";
  }
  function visibleBoard() {
    return board && board.base === fxBase ? board : null;
  }
  function charCols(el) {
    const probe = byId("probe");
    const ch = probe.getBoundingClientRect().width || 8;
    return Math.max(16, Math.floor(el.clientWidth / ch));
  }
  function paintRules() {
    const cols = charCols(byId("screen"));
    const tapeReady = CRYPTO_PAIRS.some((pair) => tracks.get(pair)?.lastText) || eurBoard !== null;
    byId("tape-top").textContent = frameLine(cols, "TAPE", tapeReady ? "SPOT + ECB" : "WAITING", "top");
    byId("tape-bot").textContent = frameLine(cols, "", "", "bottom");
    byId("crypto-top").textContent = frameLine(
      cols,
      "CRYPTO SPOT \xB7 COINBASE",
      pollLabel(paused, cryptoLeft),
      "top"
    );
    byId("crypto-bot").textContent = frameLine(cols, "", "", "bottom");
    const shown = visibleBoard();
    byId("fx-top").textContent = frameLine(
      cols,
      "FX BOARD \xB7 FRANKFURTER",
      shown ? `ECB ${shown.date}` : "ECB \u2014",
      "top"
    );
    byId("fx-bot").textContent = frameLine(cols, "", "", "bottom");
  }
  function renderClock() {
    byId("clock").textContent = `LOCAL ${localClock(/* @__PURE__ */ new Date())}`;
  }
  function renderCountdown() {
    byId("crypto-count").textContent = pollLabel(paused, cryptoLeft);
  }
  function tapeItems() {
    const items = CRYPTO_PAIRS.map((pair) => {
      const track = tracks.get(pair) ?? emptyTrack();
      const has = track.lastText !== null && track.last !== null;
      return {
        label: pair,
        text: track.lastText,
        arrow: has ? deltaArrow(track.prev, track.last) : null
      };
    });
    for (const [from, to] of TAPE_FX) {
      const label = `${from}/${to}`;
      const view = crossView.get(label);
      items.push(view ? { label, text: view.text, arrow: view.arrow } : { label, text: null, arrow: null });
    }
    return items;
  }
  function colorTape(body) {
    return body.split("\u25B2").join('<span class="up">\u25B2</span>').split("\u25BC").join('<span class="down">\u25BC</span>').split("=").join('<span class="flat">=</span>');
  }
  function renderTape() {
    const body = `${tapeText(tapeItems())}   \u2502   `;
    if (body === tapeCache) return;
    tapeCache = body;
    const html = colorTape(body);
    byId("tape-a").innerHTML = html;
    byId("tape-b").innerHTML = html;
    const seconds = Math.max(28, Math.round(body.length / 5));
    byId("tape-track").style.animationDuration = `${seconds}s`;
  }
  function renderCrypto() {
    for (const pair of CRYPTO_PAIRS) {
      const track = tracks.get(pair) ?? emptyTrack();
      const last = document.querySelector(`[data-pair="${pair}"][data-field="last"]`);
      const high = document.querySelector(`[data-pair="${pair}"][data-field="high"]`);
      const low = document.querySelector(`[data-pair="${pair}"][data-field="low"]`);
      const spark = document.querySelector(`[data-pair="${pair}"][data-field="spark"]`);
      const name = document.querySelector(`[data-pair="${pair}"][data-field="pair"]`);
      if (!last || !high || !low || !spark || !name) continue;
      last.replaceChildren();
      if (track.lastText === null || track.last === null) {
        last.textContent = "\u2014";
      } else {
        const arrow = deltaArrow(track.prev, track.last);
        last.append(document.createTextNode(track.lastText));
        const mark = document.createElement("span");
        mark.className = tone(arrow);
        mark.textContent = ` ${arrow}`;
        last.append(mark);
      }
      high.textContent = track.highText ?? "\u2014";
      low.textContent = track.lowText ?? "\u2014";
      spark.textContent = track.ticks.length === 0 ? "\u2014" : sparkline(track.ticks);
      name.classList.toggle("stale", track.lastText !== null && !livePairs.has(pair));
    }
    const status = byId("crypto-status");
    status.textContent = cryptoNote;
    status.className = `status ${cryptoKind}`;
    const lines = CRYPTO_PAIRS.map((pair) => {
      const stamp = stamps.get(pair);
      return `${pair}  Last-Modified: ${stamp ?? "\u2014"}`;
    });
    byId("crypto-stamps").textContent = lines.join("\n");
    renderCross();
  }
  function renderFx() {
    const shown = visibleBoard();
    byId("fx-per").textContent = `PER 1 ${fxBase}`;
    const status = byId("fx-status");
    status.textContent = fxNote;
    status.className = `status ${fxKind}`;
    for (const code of FX_CODES) {
      const rate = document.querySelector(`[data-code="${code}"] [data-field="rate"]`);
      const delta = document.querySelector(`[data-code="${code}"] [data-field="delta"]`);
      const row = document.querySelector(`[data-code="${code}"]`);
      if (!rate || !delta || !row) continue;
      if (!shown) {
        rate.textContent = "\u2014";
        delta.textContent = "\u2014";
        delta.className = "fx-delta flat";
      } else {
        const info = rateRows(shown.base, shown.rates, [code])[0];
        rate.textContent = info?.text ?? "\u2014";
        if (info?.base) {
          delta.textContent = "BASE";
          delta.className = "fx-delta flat";
        } else if (info?.rate === null) {
          delta.textContent = "\u2014";
          delta.className = "fx-delta flat";
        } else {
          const arrow = rowArrow.get(code) ?? "=";
          delta.textContent = arrow;
          delta.className = `fx-delta ${tone(arrow)}`;
        }
      }
      row.classList.toggle("is-selected", code === crossCode);
      row.setAttribute("aria-pressed", code === crossCode ? "true" : "false");
      row.classList.toggle("is-base", code === fxBase);
    }
    renderSeries();
    renderConvert();
    renderCross();
    markBases();
  }
  function renderCross() {
    const shown = visibleBoard();
    const base = shown?.base ?? "";
    const rates = shown?.rates ?? {};
    const btc = crossPrice("BTC", tracks.get("BTC-USD")?.last ?? null, crossCode, base, rates);
    const eth = crossPrice("ETH", tracks.get("ETH-USD")?.last ?? null, crossCode, base, rates);
    byId("cross-btc").textContent = `${btc.pair}  ${btc.text}`;
    byId("cross-eth").textContent = `${eth.pair}  ${eth.text}`;
    byId("cross-src").textContent = crossSource(crossCode, btc.rate);
  }
  function renderSeries() {
    byId("spark-label").textContent = seriesNote;
    byId("spark").textContent = seriesSpark === "" ? "\u2014" : seriesSpark;
    byId("spark-meta").textContent = seriesRange;
  }
  function renderConvert() {
    const raw = byId("conv-amount").value.trim();
    const from = byId("conv-from").value;
    const to = byId("conv-to").value;
    const out = byId("conv-out");
    const shown = visibleBoard();
    if (raw === "") {
      out.textContent = "ENTER AN AMOUNT";
      return;
    }
    const amount = Number(raw);
    if (!Number.isFinite(amount)) {
      out.textContent = "ENTER A NUMBER";
      return;
    }
    if (!shown) {
      out.textContent = "RATES UNAVAILABLE";
      return;
    }
    const value = convert(amount, from, to, shown.base, shown.rates);
    if (value === null) {
      out.textContent = "RATE UNAVAILABLE";
      return;
    }
    out.textContent = `${raw} ${from} = ${formatRate(value)} ${to}    ECB ${shown.date}`;
  }
  function markBases() {
    document.querySelectorAll("[data-base]").forEach((button) => {
      button.setAttribute("aria-pressed", button.dataset.base === fxBase ? "true" : "false");
    });
  }
  function applyEur(next) {
    for (const [from, to] of TAPE_FX) {
      const label = `${from}/${to}`;
      const value = convert(1, from, to, "EUR", next.rates);
      if (value === null) {
        crossView.delete(label);
        continue;
      }
      const prev = prevCross.get(label) ?? null;
      crossView.set(label, { text: formatRate(value), arrow: deltaArrow(prev, value) });
      prevCross.set(label, value);
    }
    eurBoard = next;
  }
  function applyBoard(next) {
    const prior = board;
    const same = prior !== null && prior.base === next.base;
    for (const code of FX_CODES) {
      const rate = code === next.base ? 1 : next.rates[code];
      if (typeof rate !== "number" || !Number.isFinite(rate)) {
        rowArrow.delete(code);
        continue;
      }
      const previous = !same || prior === null ? null : code === prior.base ? 1 : prior.rates[code] ?? null;
      rowArrow.set(code, deltaArrow(typeof previous === "number" ? previous : null, rate));
    }
    board = next;
  }
  function ensureQuote() {
    if (fxQuote === fxBase || !FX_CODES.some((code) => code === fxQuote)) {
      fxQuote = FX_CODES.find((code) => code !== fxBase) ?? "USD";
    }
  }
  function clearSeries() {
    seriesNote = "30D WAITING";
    seriesSpark = "";
    seriesRange = "";
  }
  function setCryptoNote(fails) {
    const any = CRYPTO_PAIRS.some((pair) => tracks.get(pair)?.lastText);
    if (fails.length === 0) {
      cryptoNote = "LIVE";
      cryptoKind = "ok";
      return;
    }
    const detail = fails.join(" \xB7 ");
    if (!any) {
      cryptoNote = `COINBASE UNREACHABLE \u2014 NO PRICES \xB7 ${detail}`;
      cryptoKind = "bad";
      return;
    }
    cryptoNote = `${fails.length === CRYPTO_PAIRS.length ? "STALE" : "PARTIAL"} \xB7 ${detail}`;
    cryptoKind = "stale";
  }
  async function runCrypto() {
    const token = ++cryptoToken;
    const results = await Promise.all(
      CRYPTO_PAIRS.map(async (pair) => {
        try {
          const hit = await fetchSpot(pair);
          return { pair, hit, message: "" };
        } catch (err) {
          const message = err instanceof Error ? err.message : `${pair} UNREACHABLE`;
          return { pair, hit: null, message };
        }
      })
    );
    if (token !== cryptoToken) return;
    const fails = [];
    for (const result of results) {
      if (result.hit) {
        const track = tracks.get(result.pair) ?? emptyTrack();
        tracks.set(result.pair, pushTick(track, result.hit.amount, result.hit.value));
        if (result.hit.lastModified) stamps.set(result.pair, result.hit.lastModified);
        livePairs.add(result.pair);
      } else {
        livePairs.delete(result.pair);
        fails.push(result.message);
      }
    }
    setCryptoNote(fails);
    renderCrypto();
    renderTape();
    paintRules();
  }
  async function runSeries() {
    const token = ++seriesToken;
    const base = fxBase;
    const quote = fxQuote;
    const end = utcDay(/* @__PURE__ */ new Date());
    const start = shiftDay(end, -30);
    seriesNote = `30D LOADING ${quote} PER 1 ${base}`;
    seriesSpark = "";
    seriesRange = "";
    renderSeries();
    try {
      const series = await fetchSeries(base, quote, start, end);
      if (token !== seriesToken) return;
      const low = Math.min(...series.values);
      const high = Math.max(...series.values);
      seriesSpark = sparkline(series.values);
      seriesRange = `${series.start} .. ${series.end}`;
      seriesNote = `30D ${quote} PER 1 ${base}   LOW ${formatRate(low)}   HIGH ${formatRate(high)}`;
    } catch (err) {
      if (token !== seriesToken) return;
      seriesSpark = "";
      seriesRange = "";
      seriesNote = err instanceof Error ? err.message : "SERIES UNREACHABLE";
    }
    renderSeries();
  }
  async function runFx() {
    const token = ++fxToken;
    const base = fxBase;
    try {
      const next = await fetchLatest(base);
      if (token !== fxToken) return;
      applyBoard(next);
      if (base === "EUR") applyEur(next);
      fxNote = `ECB ${next.date}`;
      fxKind = "ok";
      renderFx();
      renderTape();
      paintRules();
      void runSeries();
      if (base !== "EUR") {
        try {
          const eur = await fetchLatest("EUR");
          if (token !== fxToken) return;
          applyEur(eur);
          renderTape();
        } catch {
          if (token !== fxToken) return;
          if (!eurBoard) renderTape();
        }
      }
    } catch (err) {
      if (token !== fxToken) return;
      const message = err instanceof Error ? err.message : "FRANKFURTER UNREACHABLE";
      const kept = board !== null && board.base === base;
      fxNote = kept ? `STALE \xB7 ${message}` : message;
      fxKind = kept ? "stale" : "bad";
      renderFx();
      paintRules();
    }
  }
  function buildCryptoGrid() {
    const grid = byId("crypto-grid");
    for (const pair of CRYPTO_PAIRS) {
      const name = document.createElement("div");
      name.className = "cg-pair";
      name.dataset.pair = pair;
      name.dataset.field = "pair";
      name.textContent = pair;
      const last = document.createElement("div");
      last.className = "cg-last";
      last.dataset.pair = pair;
      last.dataset.field = "last";
      last.textContent = "\u2014";
      const high = document.createElement("div");
      high.className = "cg-high";
      high.dataset.pair = pair;
      high.dataset.field = "high";
      high.textContent = "\u2014";
      const low = document.createElement("div");
      low.className = "cg-low";
      low.dataset.pair = pair;
      low.dataset.field = "low";
      low.textContent = "\u2014";
      const spark = document.createElement("div");
      spark.className = "cg-spark";
      spark.dataset.pair = pair;
      spark.dataset.field = "spark";
      spark.textContent = "\u2014";
      grid.append(name, last, high, low, spark);
    }
  }
  function buildFxRows() {
    const list = byId("fx-rows");
    for (const code of FX_CODES) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "fx-row";
      row.dataset.code = code;
      const name = document.createElement("span");
      name.className = "fx-code";
      name.textContent = code;
      const rate = document.createElement("span");
      rate.className = "fx-rate";
      rate.dataset.field = "rate";
      rate.textContent = "\u2014";
      const delta = document.createElement("span");
      delta.className = "fx-delta flat";
      delta.dataset.field = "delta";
      delta.textContent = "\u2014";
      row.append(name, rate, delta);
      list.append(row);
    }
  }
  function buildSelects() {
    for (const id of ["conv-from", "conv-to"]) {
      const select = byId(id);
      for (const code of FX_CODES) {
        const option = document.createElement("option");
        option.value = code;
        option.textContent = code;
        select.append(option);
      }
    }
    byId("conv-from").value = "USD";
    byId("conv-to").value = "EUR";
  }
  function fillEdges() {
    const text = "\u2502\n".repeat(160);
    document.querySelectorAll(".edge").forEach((edge) => {
      edge.textContent = text;
    });
  }
  function wire() {
    byId("btn-refresh").addEventListener("click", () => {
      cryptoLeft = 10;
      renderCountdown();
      paintRules();
      void runCrypto();
    });
    byId("btn-pause").addEventListener("click", () => {
      paused = !paused;
      const button = byId("btn-pause");
      button.textContent = paused ? "[ RESUME ]" : "[ PAUSE ]";
      button.setAttribute("aria-pressed", paused ? "true" : "false");
      renderCountdown();
      paintRules();
    });
    byId("btn-fx-reload").addEventListener("click", () => {
      fxLeft = 60;
      void runFx();
    });
    byId("fx-bases").addEventListener("click", (event) => {
      const button = event.target.closest("button");
      const next = button?.dataset.base;
      if (!next || next === fxBase || !FX_BASES.some((code) => code === next)) return;
      fxBase = next;
      ensureQuote();
      clearSeries();
      fxNote = `LOADING ${fxBase}`;
      fxKind = "ok";
      fxLeft = 60;
      renderFx();
      paintRules();
      void runFx();
    });
    byId("fx-rows").addEventListener("click", (event) => {
      const button = event.target.closest("button");
      const code = button?.dataset.code;
      if (!code || !FX_CODES.some((item) => item === code) || code === crossCode) return;
      crossCode = code;
      if (code !== fxBase && code !== fxQuote) {
        fxQuote = code;
        clearSeries();
        renderFx();
        void runSeries();
        return;
      }
      renderFx();
    });
    const amount = byId("conv-amount");
    const from = byId("conv-from");
    const to = byId("conv-to");
    amount.addEventListener("input", renderConvert);
    from.addEventListener("change", renderConvert);
    to.addEventListener("change", renderConvert);
  }
  function tick() {
    renderClock();
    if (!paused) {
      cryptoLeft -= 1;
      if (cryptoLeft <= 0) {
        cryptoLeft = 10;
        void runCrypto();
      }
    }
    fxLeft -= 1;
    if (fxLeft <= 0) {
      fxLeft = 60;
      void runFx();
    }
    renderCountdown();
    paintRules();
  }
  function boot() {
    buildCryptoGrid();
    buildFxRows();
    buildSelects();
    fillEdges();
    wire();
    renderClock();
    renderCountdown();
    renderCrypto();
    renderFx();
    renderTape();
    paintRules();
    const screen = byId("screen");
    const observer = new ResizeObserver(() => paintRules());
    observer.observe(screen);
    void runCrypto();
    void runFx();
    window.setInterval(tick, 1e3);
  }
  boot();
})();
