import type { Costs, MarketClass, Mode, TF } from "./types";

export interface TfInfo {
  id: TF;
  label: string;
  ms: number;
  mode: Mode;
}

export const TIMEFRAMES: TfInfo[] = [
  { id: "1m", label: "1m", ms: 60_000, mode: "scalping" },
  { id: "5m", label: "5m", ms: 300_000, mode: "scalping" },
  { id: "15m", label: "15m", ms: 900_000, mode: "scalping" },
  { id: "30m", label: "30m", ms: 1_800_000, mode: "intraday" },
  { id: "1h", label: "1h", ms: 3_600_000, mode: "intraday" },
  { id: "4h", label: "4h", ms: 14_400_000, mode: "intraday" },
  { id: "1d", label: "1D", ms: 86_400_000, mode: "intraday" },
];

export const SCALP_TFS: TF[] = ["1m", "5m", "15m"];
export const INTRADAY_TFS: TF[] = ["30m", "1h", "4h"];

export const tfInfo = (tf: TF): TfInfo => TIMEFRAMES.find((t) => t.id === tf)!;
export const tfMs = (tf: TF): number => tfInfo(tf).ms;
export const tfMode = (tf: TF): Mode => tfInfo(tf).mode;

export const GOLD_SYMBOL = "XAUUSD";

export const FOREX_PAIRS = [
  "EURUSD", "GBPUSD", "USDJPY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD",
  "EURGBP", "EURJPY", "GBPJPY", "EURCHF", "AUDJPY", "EURAUD", "GBPAUD",
  "GBPCHF", "CADJPY", "AUDCAD", "AUDNZD", "EURCAD", "EURNZD", "NZDJPY",
  "CHFJPY", "GBPCAD", "GBPNZD", "AUDCHF", "CADCHF", "NZDCAD", "NZDCHF",
];

export function classify(symbol: string): MarketClass {
  if (symbol === GOLD_SYMBOL) return "gold";
  if (FOREX_PAIRS.includes(symbol)) return "forex";
  return "crypto";
}

export function defaultCosts(cls: MarketClass): Costs {
  if (cls === "crypto") return { feePct: 0.04, spreadPct: 0.01, slipPct: 0.01 };
  if (cls === "gold") return { feePct: 0, spreadPct: 0.015, slipPct: 0.005 };
  return { feePct: 0, spreadPct: 0.008, slipPct: 0.003 };
}

export function decimalsFor(price: number): number {
  const p = Math.abs(price);
  if (!isFinite(p) || p === 0) return 2;
  if (p >= 1000) return 2;
  if (p >= 100) return 3;
  if (p >= 10) return 3;
  if (p >= 1) return 4;
  if (p >= 0.1) return 5;
  if (p >= 0.01) return 6;
  return 8;
}

export function fmtPrice(price: number | undefined | null, ref?: number): string {
  if (price === undefined || price === null || !isFinite(price)) return "–";
  return price.toFixed(decimalsFor(ref ?? price));
}

export function displaySymbol(symbol: string): string {
  if (symbol === GOLD_SYMBOL) return "XAU/USD";
  if (FOREX_PAIRS.includes(symbol)) return `${symbol.slice(0, 3)}/${symbol.slice(3)}`;
  return symbol.endsWith("USDT") ? `${symbol.slice(0, -4)}/USDT` : symbol;
}
