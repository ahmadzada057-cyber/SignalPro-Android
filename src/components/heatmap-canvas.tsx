"use client";

import { useEffect, useRef } from "react";
import type { Snapshot, Wall } from "@/lib/client/hooks";
import { fmtPrice } from "@/lib/markets";
import { fmtCompact } from "./ui";

type RGB = [number, number, number];
const lerp = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const ramp = (stops: RGB[], v: number): RGB => {
  const x = Math.min(0.9999, Math.max(0, v)) * (stops.length - 1);
  const i = Math.floor(x);
  return lerp(stops[i], stops[i + 1], x - i);
};
const BID: RGB[] = [[6, 24, 40], [8, 80, 110], [0, 170, 190], [60, 235, 175], [210, 255, 215]];
const ASK: RGB[] = [[30, 10, 40], [100, 24, 110], [210, 50, 110], [255, 140, 50], [255, 240, 130]];

/** HD canvas liquidity heatmap: x = time (newest right), y = price, colour = resting size. */
export default function HeatmapCanvas({ snaps, step, walls = [], height = 340, accent = "#4f8cff" }: { snaps: Snapshot[]; step: number; walls?: Wall[]; height?: number; accent?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const cv = ref.current;
    const box = wrap.current;
    if (!cv || !box) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const W = box.clientWidth;
      const H = height;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      const g = cv.getContext("2d");
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = "#060a11";
      g.fillRect(0, 0, W, H);
      if (!snaps.length) return;
      const gutter = 62;
      const plotW = W - gutter;
      const colW = Math.max(2, plotW / 160);
      const cols = Math.floor(plotW / colW);
      const view = snaps.slice(-cols);
      const last = view[view.length - 1];
      const mid = last.mid;
      const lowBid = Math.min(...last.bids.map((b) => b[0]), mid);
      const highAsk = Math.max(...last.asks.map((a) => a[0]), mid);
      let R = Math.min(mid - lowBid, highAsk - mid, mid * 0.02);
      const mids = view.map((s) => s.mid);
      const trail = Math.max(...mids) - Math.min(...mids);
      R = Math.max(R, trail * 0.75 + step * 6, step * 12);
      const yMin = mid - R;
      const yMax = mid + R;
      const Y = (p: number) => H - ((p - yMin) / (yMax - yMin)) * H;
      const rowH = Math.max(1.2, (step / (yMax - yMin)) * H);
      // normalisation: 97th percentile of notional so one huge wall does not wash everything out
      const vals: number[] = [];
      for (const s of view) {
        for (const [p, q] of s.bids) if (p >= yMin) vals.push(p * q);
        for (const [p, q] of s.asks) if (p <= yMax) vals.push(p * q);
      }
      vals.sort((a, b) => a - b);
      const cap = vals[Math.floor(vals.length * 0.97)] || 1;
      const x0 = plotW - view.length * colW;
      view.forEach((s, i) => {
        const x = x0 + i * colW;
        for (const [p, q] of s.bids) {
          if (p < yMin) continue;
          const v = Math.sqrt(Math.min(1, (p * q) / cap));
          const [r, gg, b] = ramp(BID, v);
          g.fillStyle = `rgb(${r | 0},${gg | 0},${b | 0})`;
          g.fillRect(x, Y(p) - rowH, colW + 0.6, rowH + 0.4);
        }
        for (const [p, q] of s.asks) {
          if (p > yMax) continue;
          const v = Math.sqrt(Math.min(1, (p * q) / cap));
          const [r, gg, b] = ramp(ASK, v);
          g.fillStyle = `rgb(${r | 0},${gg | 0},${b | 0})`;
          g.fillRect(x, Y(p) - rowH, colW + 0.6, rowH + 0.4);
        }
      });
      // price trail
      g.strokeStyle = "rgba(255,255,255,0.92)";
      g.lineWidth = 1.4;
      g.beginPath();
      view.forEach((s, i) => {
        const x = x0 + i * colW + colW / 2;
        const y = Y(s.mid);
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      });
      g.stroke();
      // strong walls
      g.font = "10px ui-monospace, Menlo, monospace";
      g.textBaseline = "middle";
      for (const w of walls) {
        if (w.price < yMin || w.price > yMax) continue;
        const y = Y(w.price) - rowH / 2;
        g.strokeStyle = w.side === "bid" ? "rgba(60,235,175,0.9)" : "rgba(255,140,50,0.95)";
        g.setLineDash([5, 4]);
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(x0, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]);
        g.fillStyle = "rgba(5,8,14,0.78)";
        g.fillRect(x0 + 2, y - 8, 78, 14);
        g.fillStyle = w.side === "bid" ? "#5af0b8" : "#ffb070";
        g.textAlign = "left";
        g.fillText(`WALL $${fmtCompact(w.notional)}`, x0 + 5, y - 1);
      }
      // price axis
      g.fillStyle = "#0a1019";
      g.fillRect(plotW, 0, gutter, H);
      g.strokeStyle = "#1a2535";
      g.beginPath(); g.moveTo(plotW + 0.5, 0); g.lineTo(plotW + 0.5, H); g.stroke();
      g.fillStyle = "#7d8a9c";
      g.textAlign = "left";
      for (let k = 0; k <= 6; k++) {
        const p = yMin + ((yMax - yMin) * k) / 6;
        g.fillText(fmtPrice(p, mid), plotW + 5, Y(p));
      }
      const my = Y(mid);
      g.fillStyle = accent;
      g.fillRect(plotW, my - 8, gutter, 16);
      g.fillStyle = "#fff";
      g.fillText(fmtPrice(mid, mid), plotW + 5, my);
      // time labels
      g.fillStyle = "rgba(125,138,156,0.9)";
      g.textAlign = "left";
      const spanSec = Math.round((last.t - view[0].t) / 1000);
      g.fillText(`−${spanSec >= 120 ? Math.round(spanSec / 60) + "m" : spanSec + "s"}`, 6, H - 8);
      g.textAlign = "right";
      g.fillText("now", plotW - 6, H - 8);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(box);
    return () => ro.disconnect();
  }, [snaps, step, walls, height, accent]);

  return (
    <div ref={wrap} className="w-full overflow-hidden rounded-xl border border-line">
      <canvas ref={ref} className="block" />
    </div>
  );
}
