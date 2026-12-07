import type { Candle } from "../types";

const nan = NaN;
const isNum = (x: number) => x === x;

export function sma(v: number[], p: number): number[] {
  const out = new Array<number>(v.length).fill(nan);
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < v.length; i++) {
    if (isNum(v[i])) {
      sum += v[i];
      cnt++;
    }
    if (i >= p && isNum(v[i - p])) {
      sum -= v[i - p];
      cnt--;
    }
    if (i >= p - 1 && cnt === p) out[i] = sum / p;
  }
  return out;
}

export function ema(v: number[], p: number): number[] {
  const out = new Array<number>(v.length).fill(nan);
  const k = 2 / (p + 1);
  let prev = nan;
  let seed = 0;
  let seedCnt = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (!isNum(x)) continue;
    if (!isNum(prev)) {
      seed += x;
      seedCnt++;
      if (seedCnt === p) {
        prev = seed / p;
        out[i] = prev;
      }
    } else {
      prev = x * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

export function rsi(close: number[], p = 14): number[] {
  const out = new Array<number>(close.length).fill(nan);
  let ag = 0;
  let al = 0;
  for (let i = 1; i < close.length; i++) {
    const d = close[i] - close[i - 1];
    const g = Math.max(d, 0);
    const l = Math.max(-d, 0);
    if (i <= p) {
      ag += g / p;
      al += l / p;
      if (i === p) out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    } else {
      ag = (ag * (p - 1) + g) / p;
      al = (al * (p - 1) + l) / p;
      out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
  }
  return out;
}

export function macd(close: number[], f = 12, s = 26, sg = 9) {
  const ef = ema(close, f);
  const es = ema(close, s);
  const line = close.map((_, i) => (isNum(ef[i]) && isNum(es[i]) ? ef[i] - es[i] : nan));
  const signal = ema(line, sg);
  const hist = line.map((x, i) => (isNum(x) && isNum(signal[i]) ? x - signal[i] : nan));
  return { line, signal, hist };
}

export function atr(c: Candle[], p = 14): number[] {
  const out = new Array<number>(c.length).fill(nan);
  let prev = nan;
  for (let i = 1; i < c.length; i++) {
    const tr = Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c));
    if (i < p) continue;
    if (i === p) {
      let s = 0;
      for (let j = 1; j <= p; j++) {
        s += Math.max(c[j].h - c[j].l, Math.abs(c[j].h - c[j - 1].c), Math.abs(c[j].l - c[j - 1].c));
      }
      prev = s / p;
    } else prev = (prev * (p - 1) + tr) / p;
    out[i] = prev;
  }
  return out;
}

export function bollinger(close: number[], p = 20, k = 2) {
  const mid = sma(close, p);
  const up = new Array<number>(close.length).fill(nan);
  const lo = new Array<number>(close.length).fill(nan);
  const width = new Array<number>(close.length).fill(nan);
  for (let i = p - 1; i < close.length; i++) {
    if (!isNum(mid[i])) continue;
    let s = 0;
    for (let j = i - p + 1; j <= i; j++) s += (close[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / p);
    up[i] = mid[i] + k * sd;
    lo[i] = mid[i] - k * sd;
    width[i] = mid[i] ? (up[i] - lo[i]) / mid[i] : nan;
  }
  return { mid, up, lo, width };
}

/** Session VWAP, reset each UTC day. For daily candles a rolling 20-bar VWAP is used. */
export function vwap(c: Candle[], barMs: number): number[] {
  const out = new Array<number>(c.length).fill(nan);
  if (barMs >= 86_400_000) {
    for (let i = 0; i < c.length; i++) {
      let pv = 0;
      let vv = 0;
      for (let j = Math.max(0, i - 19); j <= i; j++) {
        const tp = (c[j].h + c[j].l + c[j].c) / 3;
        const w = c[j].v || 1;
        pv += tp * w;
        vv += w;
      }
      out[i] = pv / vv;
    }
    return out;
  }
  let day = -1;
  let pv = 0;
  let vv = 0;
  for (let i = 0; i < c.length; i++) {
    const d = Math.floor(c[i].t / 86_400_000);
    if (d !== day) {
      day = d;
      pv = 0;
      vv = 0;
    }
    const tp = (c[i].h + c[i].l + c[i].c) / 3;
    const w = c[i].v > 0 ? c[i].v : 1;
    pv += tp * w;
    vv += w;
    out[i] = pv / vv;
  }
  return out;
}

export function stochastic(c: Candle[], kp = 14, dp = 3) {
  const k = new Array<number>(c.length).fill(nan);
  for (let i = kp - 1; i < c.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kp + 1; j <= i; j++) {
      hh = Math.max(hh, c[j].h);
      ll = Math.min(ll, c[j].l);
    }
    k[i] = hh === ll ? 50 : ((c[i].c - ll) / (hh - ll)) * 100;
  }
  return { k, d: sma(k, dp) };
}

export function adx(c: Candle[], p = 14) {
  const n = c.length;
  const adxArr = new Array<number>(n).fill(nan);
  const pdi = new Array<number>(n).fill(nan);
  const mdi = new Array<number>(n).fill(nan);
  let trS = 0;
  let pS = 0;
  let mS = 0;
  let adxPrev = nan;
  const dxs: number[] = [];
  for (let i = 1; i < n; i++) {
    const up = c[i].h - c[i - 1].h;
    const dn = c[i - 1].l - c[i].l;
    const pdm = up > dn && up > 0 ? up : 0;
    const mdm = dn > up && dn > 0 ? dn : 0;
    const tr = Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c));
    if (i <= p) {
      trS += tr;
      pS += pdm;
      mS += mdm;
      if (i < p) continue;
    } else {
      trS = trS - trS / p + tr;
      pS = pS - pS / p + pdm;
      mS = mS - mS / p + mdm;
    }
    const pi = trS ? (100 * pS) / trS : 0;
    const mi = trS ? (100 * mS) / trS : 0;
    pdi[i] = pi;
    mdi[i] = mi;
    const dx = pi + mi ? (100 * Math.abs(pi - mi)) / (pi + mi) : 0;
    dxs.push(dx);
    if (dxs.length === p) {
      adxPrev = dxs.reduce((a, b) => a + b, 0) / p;
      adxArr[i] = adxPrev;
    } else if (dxs.length > p) {
      adxPrev = (adxPrev * (p - 1) + dx) / p;
      adxArr[i] = adxPrev;
    }
  }
  return { adx: adxArr, pdi, mdi };
}

export function supertrend(c: Candle[], atrArr: number[], mult = 3) {
  const n = c.length;
  const dir = new Array<number>(n).fill(0);
  const line = new Array<number>(n).fill(nan);
  let fu = nan;
  let fl = nan;
  let d = 1;
  for (let i = 0; i < n; i++) {
    if (!isNum(atrArr[i])) continue;
    const hl2 = (c[i].h + c[i].l) / 2;
    const bu = hl2 + mult * atrArr[i];
    const bl = hl2 - mult * atrArr[i];
    const pfu = fu;
    const pfl = fl;
    fu = !isNum(pfu) || bu < pfu || c[i - 1].c > pfu ? bu : pfu;
    fl = !isNum(pfl) || bl > pfl || c[i - 1].c < pfl ? bl : pfl;
    if (d === 1 && c[i].c < fl) d = -1;
    else if (d === -1 && c[i].c > fu) d = 1;
    dir[i] = d;
    line[i] = d === 1 ? fl : fu;
  }
  return { dir, line };
}

/** Donchian channel using the *previous* p bars (current bar excluded). */
export function donchian(c: Candle[], p = 20) {
  const hi = new Array<number>(c.length).fill(nan);
  const lo = new Array<number>(c.length).fill(nan);
  for (let i = p; i < c.length; i++) {
    let h = -Infinity;
    let l = Infinity;
    for (let j = i - p; j < i; j++) {
      h = Math.max(h, c[j].h);
      l = Math.min(l, c[j].l);
    }
    hi[i] = h;
    lo[i] = l;
  }
  return { hi, lo };
}

export interface VolumeProfile {
  bins: { price: number; vol: number }[];
  poc: number;
  vah: number;
  val: number;
}

export function volumeProfile(c: Candle[], bins = 48): VolumeProfile | null {
  if (c.length < 5) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (const x of c) {
    hi = Math.max(hi, x.h);
    lo = Math.min(lo, x.l);
  }
  if (!(hi > lo)) return null;
  const step = (hi - lo) / bins;
  const arr = Array.from({ length: bins }, (_, i) => ({ price: lo + step * (i + 0.5), vol: 0 }));
  for (const x of c) {
    const w = x.v > 0 ? x.v : 1;
    const a = Math.max(0, Math.floor((x.l - lo) / step));
    const b = Math.min(bins - 1, Math.floor((x.h - lo) / step));
    const share = w / (b - a + 1);
    for (let i = a; i <= b; i++) arr[i].vol += share;
  }
  let pocI = 0;
  for (let i = 1; i < bins; i++) if (arr[i].vol > arr[pocI].vol) pocI = i;
  const total = arr.reduce((s, x) => s + x.vol, 0);
  let acc = arr[pocI].vol;
  let a = pocI;
  let b = pocI;
  while (acc < total * 0.7 && (a > 0 || b < bins - 1)) {
    const l = a > 0 ? arr[a - 1].vol : -1;
    const r = b < bins - 1 ? arr[b + 1].vol : -1;
    if (l >= r) {
      a--;
      acc += arr[a].vol;
    } else {
      b++;
      acc += arr[b].vol;
    }
  }
  return { bins: arr, poc: arr[pocI].price, vah: arr[b].price + step / 2, val: arr[a].price - step / 2 };
}

export function lastValid(a: number[]): number {
  for (let i = a.length - 1; i >= 0; i--) if (isNum(a[i])) return a[i];
  return nan;
}
