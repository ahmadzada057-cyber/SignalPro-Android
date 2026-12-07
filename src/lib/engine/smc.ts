import type { Candle } from "../types";

export interface Zone {
  kind: "FVG" | "OB";
  dir: 1 | -1;
  top: number;
  bottom: number;
  i0: number;
  iEnd: number | null; // mitigation index
  tested: boolean;
}
export interface StructEvent {
  type: "BOS" | "CHoCH";
  dir: 1 | -1;
  level: number;
  iLevel: number;
  i: number;
}
export interface Sweep {
  dir: 1 | -1; // reversal direction (+1 = lows swept → bullish)
  level: number;
  i: number;
}
export interface Swing {
  i: number;
  price: number;
  type: "H" | "L";
}
export interface SMC {
  sweepDir: Int8Array;
  bosDir: Int8Array;
  chochDir: Int8Array;
  fvgRetest: Int8Array;
  obRetest: Int8Array;
  lastSH: number[];
  lastSL: number[];
  zones: Zone[];
  events: StructEvent[];
  sweeps: Sweep[];
  swings: Swing[];
}

interface Piv {
  price: number;
  i: number;
  broken: boolean;
}

/** Causal (no look-ahead) smart-money-concepts analysis. */
export function analyzeSMC(c: Candle[], atrArr: number[], k = 3): SMC {
  const n = c.length;
  const res: SMC = {
    sweepDir: new Int8Array(n),
    bosDir: new Int8Array(n),
    chochDir: new Int8Array(n),
    fvgRetest: new Int8Array(n),
    obRetest: new Int8Array(n),
    lastSH: new Array<number>(n).fill(NaN),
    lastSL: new Array<number>(n).fill(NaN),
    zones: [],
    events: [],
    sweeps: [],
    swings: [],
  };
  let sh: Piv | null = null;
  let sl: Piv | null = null;
  let trend = 0;
  let active: Zone[] = [];

  for (let i = 0; i < n; i++) {
    // confirm pivot at p = i-k
    const p = i - k;
    if (p >= k) {
      let isH = true;
      let isL = true;
      for (let j = p - k; j <= p + k; j++) {
        if (j === p) continue;
        if (c[j].h >= c[p].h) isH = false;
        if (c[j].l <= c[p].l) isL = false;
      }
      if (isH) {
        sh = { price: c[p].h, i: p, broken: false };
        res.swings.push({ i: p, price: c[p].h, type: "H" });
      }
      if (isL) {
        sl = { price: c[p].l, i: p, broken: false };
        res.swings.push({ i: p, price: c[p].l, type: "L" });
      }
    }
    const a = atrArr[i];

    if (sh && !sh.broken) {
      if (c[i].c > sh.price) {
        sh.broken = true;
        if (trend === -1) {
          res.chochDir[i] = 1;
          res.events.push({ type: "CHoCH", dir: 1, level: sh.price, iLevel: sh.i, i });
        } else {
          res.bosDir[i] = 1;
          res.events.push({ type: "BOS", dir: 1, level: sh.price, iLevel: sh.i, i });
        }
        trend = 1;
        const from = Math.max(sl ? sl.i : 0, i - 25);
        for (let j = i - 1; j >= from; j--) {
          if (c[j].c < c[j].o) {
            const z: Zone = { kind: "OB", dir: 1, top: c[j].h, bottom: c[j].l, i0: j, iEnd: null, tested: false };
            res.zones.push(z);
            active.push(z);
            break;
          }
        }
      } else if (c[i].h > sh.price) {
        res.sweepDir[i] = -1;
        res.sweeps.push({ dir: -1, level: sh.price, i });
      }
    }
    if (sl && !sl.broken) {
      if (c[i].c < sl.price) {
        sl.broken = true;
        if (trend === 1) {
          res.chochDir[i] = -1;
          res.events.push({ type: "CHoCH", dir: -1, level: sl.price, iLevel: sl.i, i });
        } else {
          res.bosDir[i] = -1;
          res.events.push({ type: "BOS", dir: -1, level: sl.price, iLevel: sl.i, i });
        }
        trend = -1;
        const from = Math.max(sh ? sh.i : 0, i - 25);
        for (let j = i - 1; j >= from; j--) {
          if (c[j].c > c[j].o) {
            const z: Zone = { kind: "OB", dir: -1, top: c[j].h, bottom: c[j].l, i0: j, iEnd: null, tested: false };
            res.zones.push(z);
            active.push(z);
            break;
          }
        }
      } else if (c[i].l < sl.price) {
        res.sweepDir[i] = 1;
        res.sweeps.push({ dir: 1, level: sl.price, i });
      }
    }
    res.lastSH[i] = sh ? sh.price : NaN;
    res.lastSL[i] = sl ? sl.price : NaN;

    // zone retests (zones created before this bar)
    const keep: Zone[] = [];
    for (const z of active) {
      if (z.i0 >= i) {
        keep.push(z);
        continue;
      }
      if (z.dir === 1) {
        if (c[i].c < z.bottom) {
          z.iEnd = i;
          continue;
        }
        if (!z.tested && c[i].l <= z.top && c[i].c > c[i].o && c[i].c > z.bottom) {
          z.tested = true;
          if (z.kind === "FVG") res.fvgRetest[i] = 1;
          else res.obRetest[i] = 1;
        }
      } else {
        if (c[i].c > z.top) {
          z.iEnd = i;
          continue;
        }
        if (!z.tested && c[i].h >= z.bottom && c[i].c < c[i].o && c[i].c < z.top) {
          z.tested = true;
          if (z.kind === "FVG") res.fvgRetest[i] = -1;
          else res.obRetest[i] = -1;
        }
      }
      if (i - z.i0 < 120) keep.push(z);
    }
    active = keep;

    // new FVG on bar i
    if (i >= 2 && a === a) {
      if (c[i].l > c[i - 2].h && c[i].l - c[i - 2].h >= 0.3 * a) {
        const z: Zone = { kind: "FVG", dir: 1, top: c[i].l, bottom: c[i - 2].h, i0: i, iEnd: null, tested: false };
        res.zones.push(z);
        active.push(z);
      } else if (c[i].h < c[i - 2].l && c[i - 2].l - c[i].h >= 0.3 * a) {
        const z: Zone = { kind: "FVG", dir: -1, top: c[i - 2].l, bottom: c[i].h, i0: i, iEnd: null, tested: false };
        res.zones.push(z);
        active.push(z);
      }
    }
  }
  return res;
}
