import {
  CRYPTO_PAIRS,
  FX_BASES,
  FX_CODES,
  TAPE_FX,
  convert,
  crossPrice,
  crossSource,
  deltaArrow,
  emptyTrack,
  formatRate,
  frameLine,
  localClock,
  pollLabel,
  pushTick,
  rateRows,
  shiftDay,
  sparkline,
  tapeText,
  utcDay,
  type FxBoard,
  type TapeItem,
  type TickTrack,
} from "./logic.js";
import { fetchLatest, fetchSeries, fetchSpot } from "./net.js";

const tracks = new Map<string, TickTrack>(CRYPTO_PAIRS.map((pair) => [pair, emptyTrack()]));
const stamps = new Map<string, string>();
const livePairs = new Set<string>();
const rowArrow = new Map<string, "▲" | "▼" | "=">();
const crossView = new Map<string, { text: string; arrow: "▲" | "▼" | "=" }>();
const prevCross = new Map<string, number>();

let paused = false;
let cryptoLeft = 10;
let fxLeft = 60;
let fxBase: string = "EUR";
let fxQuote: string = "USD";
let crossCode: string = "USD";
let board: FxBoard | null = null;
let eurBoard: FxBoard | null = null;
let cryptoNote = "WAITING FOR COINBASE";
let cryptoKind: "ok" | "bad" | "stale" = "bad";
let fxNote = "WAITING FOR FRANKFURTER";
let fxKind: "ok" | "bad" | "stale" = "bad";
let seriesNote = "30D WAITING";
let seriesSpark = "";
let seriesRange = "";
let cryptoToken = 0;
let fxToken = 0;
let seriesToken = 0;
let tapeCache = "";

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

function tone(arrow: "▲" | "▼" | "="): string {
  if (arrow === "▲") return "up";
  if (arrow === "▼") return "down";
  return "flat";
}

function visibleBoard(): FxBoard | null {
  return board && board.base === fxBase ? board : null;
}

function charCols(el: HTMLElement): number {
  const probe = byId("probe");
  const ch = probe.getBoundingClientRect().width || 8;
  return Math.max(16, Math.floor(el.clientWidth / ch));
}

function paintRules(): void {
  const cols = charCols(byId("screen"));
  const tapeReady = CRYPTO_PAIRS.some((pair) => tracks.get(pair)?.lastText) || eurBoard !== null;
  byId("tape-top").textContent = frameLine(cols, "TAPE", tapeReady ? "SPOT + ECB" : "WAITING", "top");
  byId("tape-bot").textContent = frameLine(cols, "", "", "bottom");
  byId("crypto-top").textContent = frameLine(
    cols,
    "CRYPTO SPOT · COINBASE",
    pollLabel(paused, cryptoLeft),
    "top",
  );
  byId("crypto-bot").textContent = frameLine(cols, "", "", "bottom");
  const shown = visibleBoard();
  byId("fx-top").textContent = frameLine(
    cols,
    "FX BOARD · FRANKFURTER",
    shown ? `ECB ${shown.date}` : "ECB —",
    "top",
  );
  byId("fx-bot").textContent = frameLine(cols, "", "", "bottom");
}

function renderClock(): void {
  byId("clock").textContent = `LOCAL ${localClock(new Date())}`;
}

function renderCountdown(): void {
  byId("crypto-count").textContent = pollLabel(paused, cryptoLeft);
}

function tapeItems(): TapeItem[] {
  const items: TapeItem[] = CRYPTO_PAIRS.map((pair) => {
    const track = tracks.get(pair) ?? emptyTrack();
    const has = track.lastText !== null && track.last !== null;
    return {
      label: pair,
      text: track.lastText,
      arrow: has ? deltaArrow(track.prev, track.last) : null,
    };
  });
  for (const [from, to] of TAPE_FX) {
    const label = `${from}/${to}`;
    const view = crossView.get(label);
    items.push(view ? { label, text: view.text, arrow: view.arrow } : { label, text: null, arrow: null });
  }
  return items;
}

function colorTape(body: string): string {
  return body
    .split("▲")
    .join('<span class="up">▲</span>')
    .split("▼")
    .join('<span class="down">▼</span>')
    .split("=")
    .join('<span class="flat">=</span>');
}

function renderTape(): void {
  const body = `${tapeText(tapeItems())}   │   `;
  if (body === tapeCache) return;
  tapeCache = body;
  const html = colorTape(body);
  byId("tape-a").innerHTML = html;
  byId("tape-b").innerHTML = html;
  const seconds = Math.max(28, Math.round(body.length / 5));
  byId("tape-track").style.animationDuration = `${seconds}s`;
}

function renderCrypto(): void {
  for (const pair of CRYPTO_PAIRS) {
    const track = tracks.get(pair) ?? emptyTrack();
    const last = document.querySelector<HTMLElement>(`[data-pair="${pair}"][data-field="last"]`);
    const high = document.querySelector<HTMLElement>(`[data-pair="${pair}"][data-field="high"]`);
    const low = document.querySelector<HTMLElement>(`[data-pair="${pair}"][data-field="low"]`);
    const spark = document.querySelector<HTMLElement>(`[data-pair="${pair}"][data-field="spark"]`);
    const name = document.querySelector<HTMLElement>(`[data-pair="${pair}"][data-field="pair"]`);
    if (!last || !high || !low || !spark || !name) continue;
    last.replaceChildren();
    if (track.lastText === null || track.last === null) {
      last.textContent = "—";
    } else {
      const arrow = deltaArrow(track.prev, track.last);
      last.append(document.createTextNode(track.lastText));
      const mark = document.createElement("span");
      mark.className = tone(arrow);
      mark.textContent = ` ${arrow}`;
      last.append(mark);
    }
    high.textContent = track.highText ?? "—";
    low.textContent = track.lowText ?? "—";
    spark.textContent = track.ticks.length === 0 ? "—" : sparkline(track.ticks);
    name.classList.toggle("stale", track.lastText !== null && !livePairs.has(pair));
  }
  const status = byId("crypto-status");
  status.textContent = cryptoNote;
  status.className = `status ${cryptoKind}`;
  const lines = CRYPTO_PAIRS.map((pair) => {
    const stamp = stamps.get(pair);
    return `${pair}  Last-Modified: ${stamp ?? "—"}`;
  });
  byId("crypto-stamps").textContent = lines.join("\n");
  renderCross();
}

function renderFx(): void {
  const shown = visibleBoard();
  byId("fx-per").textContent = `PER 1 ${fxBase}`;
  const status = byId("fx-status");
  status.textContent = fxNote;
  status.className = `status ${fxKind}`;
  for (const code of FX_CODES) {
    const rate = document.querySelector<HTMLElement>(`[data-code="${code}"] [data-field="rate"]`);
    const delta = document.querySelector<HTMLElement>(`[data-code="${code}"] [data-field="delta"]`);
    const row = document.querySelector<HTMLElement>(`[data-code="${code}"]`);
    if (!rate || !delta || !row) continue;
    if (!shown) {
      rate.textContent = "—";
      delta.textContent = "—";
      delta.className = "fx-delta flat";
    } else {
      const info = rateRows(shown.base, shown.rates, [code])[0];
      rate.textContent = info?.text ?? "—";
      if (info?.base) {
        delta.textContent = "BASE";
        delta.className = "fx-delta flat";
      } else if (info?.rate === null) {
        delta.textContent = "—";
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

function renderCross(): void {
  const shown = visibleBoard();
  const base = shown?.base ?? "";
  const rates = shown?.rates ?? {};
  const btc = crossPrice("BTC", tracks.get("BTC-USD")?.last ?? null, crossCode, base, rates);
  const eth = crossPrice("ETH", tracks.get("ETH-USD")?.last ?? null, crossCode, base, rates);
  byId("cross-btc").textContent = `${btc.pair}  ${btc.text}`;
  byId("cross-eth").textContent = `${eth.pair}  ${eth.text}`;
  byId("cross-src").textContent = crossSource(crossCode, btc.rate);
}

function renderSeries(): void {
  byId("spark-label").textContent = seriesNote;
  byId("spark").textContent = seriesSpark === "" ? "—" : seriesSpark;
  byId("spark-meta").textContent = seriesRange;
}

function renderConvert(): void {
  const raw = byId<HTMLInputElement>("conv-amount").value.trim();
  const from = byId<HTMLSelectElement>("conv-from").value;
  const to = byId<HTMLSelectElement>("conv-to").value;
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

function markBases(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-base]").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.base === fxBase ? "true" : "false");
  });
}

function applyEur(next: FxBoard): void {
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

function applyBoard(next: FxBoard): void {
  const prior = board;
  const same = prior !== null && prior.base === next.base;
  for (const code of FX_CODES) {
    const rate = code === next.base ? 1 : next.rates[code];
    if (typeof rate !== "number" || !Number.isFinite(rate)) {
      rowArrow.delete(code);
      continue;
    }
    const previous = !same || prior === null ? null : code === prior.base ? 1 : (prior.rates[code] ?? null);
    rowArrow.set(code, deltaArrow(typeof previous === "number" ? previous : null, rate));
  }
  board = next;
}

function ensureQuote(): void {
  if (fxQuote === fxBase || !FX_CODES.some((code) => code === fxQuote)) {
    fxQuote = FX_CODES.find((code) => code !== fxBase) ?? "USD";
  }
}

function clearSeries(): void {
  seriesNote = "30D WAITING";
  seriesSpark = "";
  seriesRange = "";
}

function setCryptoNote(fails: string[]): void {
  const any = CRYPTO_PAIRS.some((pair) => tracks.get(pair)?.lastText);
  if (fails.length === 0) {
    cryptoNote = "LIVE";
    cryptoKind = "ok";
    return;
  }
  const detail = fails.join(" · ");
  if (!any) {
    cryptoNote = `COINBASE UNREACHABLE — NO PRICES · ${detail}`;
    cryptoKind = "bad";
    return;
  }
  cryptoNote = `${fails.length === CRYPTO_PAIRS.length ? "STALE" : "PARTIAL"} · ${detail}`;
  cryptoKind = "stale";
}

async function runCrypto(): Promise<void> {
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
    }),
  );
  if (token !== cryptoToken) return;
  const fails: string[] = [];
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

async function runSeries(): Promise<void> {
  const token = ++seriesToken;
  const base = fxBase;
  const quote = fxQuote;
  const end = utcDay(new Date());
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

async function runFx(): Promise<void> {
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
    fxNote = kept ? `STALE · ${message}` : message;
    fxKind = kept ? "stale" : "bad";
    renderFx();
    paintRules();
  }
}

function buildCryptoGrid(): void {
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
    last.textContent = "—";
    const high = document.createElement("div");
    high.className = "cg-high";
    high.dataset.pair = pair;
    high.dataset.field = "high";
    high.textContent = "—";
    const low = document.createElement("div");
    low.className = "cg-low";
    low.dataset.pair = pair;
    low.dataset.field = "low";
    low.textContent = "—";
    const spark = document.createElement("div");
    spark.className = "cg-spark";
    spark.dataset.pair = pair;
    spark.dataset.field = "spark";
    spark.textContent = "—";
    grid.append(name, last, high, low, spark);
  }
}

function buildFxRows(): void {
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
    rate.textContent = "—";
    const delta = document.createElement("span");
    delta.className = "fx-delta flat";
    delta.dataset.field = "delta";
    delta.textContent = "—";
    row.append(name, rate, delta);
    list.append(row);
  }
}

function buildSelects(): void {
  for (const id of ["conv-from", "conv-to"] as const) {
    const select = byId<HTMLSelectElement>(id);
    for (const code of FX_CODES) {
      const option = document.createElement("option");
      option.value = code;
      option.textContent = code;
      select.append(option);
    }
  }
  byId<HTMLSelectElement>("conv-from").value = "USD";
  byId<HTMLSelectElement>("conv-to").value = "EUR";
}

function fillEdges(): void {
  const text = "│\n".repeat(160);
  document.querySelectorAll<HTMLElement>(".edge").forEach((edge) => {
    edge.textContent = text;
  });
}

function wire(): void {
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
    const button = (event.target as HTMLElement).closest("button");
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
    const button = (event.target as HTMLElement).closest("button");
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
  const amount = byId<HTMLInputElement>("conv-amount");
  const from = byId<HTMLSelectElement>("conv-from");
  const to = byId<HTMLSelectElement>("conv-to");
  amount.addEventListener("input", renderConvert);
  from.addEventListener("change", renderConvert);
  to.addEventListener("change", renderConvert);
}

function tick(): void {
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

function boot(): void {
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
  window.setInterval(tick, 1000);
}

boot();
