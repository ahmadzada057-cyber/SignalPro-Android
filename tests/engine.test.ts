import test from "node:test";
import assert from "node:assert/strict";
import { computeMetrics, simulate, selectDiversePicks } from "../src/lib/engine/backtest";
import { orderflowSeries } from "../src/lib/engine/orderflow";
import { buildContext } from "../src/lib/engine/strategies";
import { generateSignals } from "../src/lib/engine/signals";
import type { Candle } from "../src/lib/types";

function candles(n = 320): Candle[] {
  const out: Candle[] = []; let p = 100;
  const start = Date.now() - n * 60_000;
  for (let i = 0; i < n; i++) {
    const drift = Math.sin(i / 9) * 0.25 + 0.04; p += drift;
    const v = 100 + (i % 13) * 4; const tb = v * (i % 2 ? 0.58 : 0.42);
    out.push({ t: start + i * 60_000, o: p - drift * 0.5, h: p + 0.4, l: p - 0.4, c: p, v, tb });
  }
  return out;
}

test("backtest metrics are finite and deterministic", () => {
  const m = computeMetrics([
    { i: 1, t: 1, dir: 1, r: 2, out: "TP2", exit: 3 },
    { i: 4, t: 4, dir: -1, r: -1, out: "SL", exit: 5 },
  ]);
  assert.equal(m.n, 2); assert.equal(m.netR, 1); assert.equal(m.exp, 0.5);
});

test("exit simulation produces finite results without look-ahead indexing", () => {
  const c: Candle[] = Array.from({ length: 30 }, (_, i) => ({ t: Date.now() - (30 - i) * 60_000, o: 100, h: i === 11 ? 104 : 101, l: 99, c: i === 11 ? 103 : 100, v: 100, tb: 50 }));
  const atr = new Array(c.length).fill(1); const sig = new Int8Array(c.length); sig[10] = 1;
  const trades = simulate(c, sig, atr, { feePct: 0, spreadPct: 0, slipPct: 0 }, 5, 25);
  assert.equal(trades.length, 1); assert.equal(trades[0].out, "TP2"); assert.equal(trades[0].r, 1.5);
});

test("CVD / delta series is finite when taker-buy volume is present", () => {
  const c = candles(100); const of = orderflowSeries(c); assert.equal(of.has, true);
  assert.ok(Number.isFinite(of.delta[99])); assert.ok(Number.isFinite(of.cvd[99]));
});

test("context is causal: appending future candles does not change prior indicators", () => {
  const c = candles(260); const a = buildContext(c.slice(0, 240), 60_000); const b = buildContext(c, 60_000);
  assert.equal(a.close[239], b.close[239]); assert.equal(a.ema20[239], b.ema20[239]); assert.equal(a.atr[239], b.atr[239]);
});

test("strategy selection enforces family diversity", () => {
  const picks = selectDiversePicks([
    { id: "trend-a", score: 10, family: "Trend" },
    { id: "trend-b", score: 9, family: "Trend" },
    { id: "mean", score: 8, family: "Mean-reversion" },
  ]);
  assert.deepEqual(picks.map((x) => x.id), ["trend-a", "mean"]);
});


test("signal generation returns a real array for synthetic candle input", () => {
  const c = candles(320);
  const out = generateSignals("BTCUSDT", "1m", c, { feePct: 0.04, spreadPct: 0.01, slipPct: 0.01 },
    { enabled: null, core: null }, { strict: false, cls: "crypto", price: c[c.length - 1].c }, Date.now());
  assert.ok(Array.isArray(out));
  for (const s of out) assert.ok(s.score >= 0 && s.score <= 100);
});

test("CVD divergence detector emits only valid direction codes", () => {
  const of = orderflowSeries(candles(120));
  for (const d of of.cdiv) assert.ok(d === -1 || d === 0 || d === 1);
});

test("TP1 structure trailing stop locks partial R without using future candles", () => {
  const c: Candle[] = Array.from({ length: 20 }, (_, i) => ({ t: Date.now() - (20 - i) * 60_000, o: 100, h: 100.5, l: 99.5, c: 100, v: 100, tb: 50 }));
  c[6] = { ...c[6], o: 100, h: 100.4, l: 99.6, c: 100.1 };
  c[7] = { ...c[7], h: 101.7, l: 99.8, c: 101.4 };
  for (let i = 8; i <= 12; i++) c[i] = { ...c[i], h: 101.8, l: 101, c: 101.4 };
  c[13] = { ...c[13], h: 101.5, l: 100.7, c: 101 };
  const sig = new Int8Array(c.length); sig[5] = 1;
  const trades = simulate(c, sig, new Array(c.length).fill(1), { feePct: 0, spreadPct: 0, slipPct: 0 }, 5, 18);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].out, "TP1TRAIL");
  assert.ok(trades[0].r > 0.5);
});
