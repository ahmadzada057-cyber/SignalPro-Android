export type TF = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";
export type Mode = "scalping" | "intraday";
export type Dir = "BUY" | "SELL";
export type MarketClass = "crypto" | "gold" | "forex";

export interface Candle {
  t: number; // open time (ms)
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  /** taker-buy base volume (Binance klines only) → real candle delta = 2*tb - v */
  tb?: number;
}

export type Level = [number, number]; // [price, size]

export interface OrderBook {
  symbol: string;
  source: string;
  ts: number;
  bids: Level[];
  asks: Level[];
  proxyOf?: string;
}

export interface Costs {
  feePct: number; // per side, percent
  spreadPct: number; // round trip, percent
  slipPct: number; // per side, percent
}

export interface MarketItem {
  symbol: string;
  cls: MarketClass;
  price?: number;
  change?: number;
  quoteVolume?: number;
}

export interface ProviderMeta {
  source: string;
  fetchedAt: number;
}
