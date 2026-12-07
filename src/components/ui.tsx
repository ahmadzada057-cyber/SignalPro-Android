"use client";

import type { ReactNode } from "react";

export const cn = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

export function fmtNum(x: number | null | undefined, d = 2): string {
  if (x === null || x === undefined || !isFinite(x)) return "–";
  return x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
export function fmtCompact(x: number | null | undefined): string {
  if (x === null || x === undefined || !isFinite(x)) return "–";
  const a = Math.abs(x);
  if (a >= 1e12) return `${(x / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${(x / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(x / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(x / 1e3).toFixed(1)}K`;
  return x.toFixed(a < 10 ? 2 : 0);
}
export function fmtPct(x: number | null | undefined, d = 1, sign = false): string {
  if (x === null || x === undefined || !isFinite(x)) return "–";
  return `${sign && x > 0 ? "+" : ""}${x.toFixed(d)}%`;
}
export function timeAgo(ts: number | string | Date | null | undefined): string {
  if (!ts) return "–";
  const t = typeof ts === "number" ? ts : new Date(ts).getTime();
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function Card({ children, className, glow }: { children: ReactNode; className?: string; glow?: "up" | "down" }) {
  return (
    <section className={cn("rounded-2xl border border-line bg-panel p-3.5", glow === "up" && "glow-up", glow === "down" && "glow-down", className)}>
      {children}
    </section>
  );
}

export function SectionTitle({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="mb-2.5 flex items-start justify-between gap-3">
      <div>
        <h3 className="text-[13px] font-semibold uppercase tracking-wider text-soft">{title}</h3>
        {sub && <p className="mt-0.5 text-[11px] leading-snug text-muted">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

type Tone = "up" | "down" | "gold" | "accent" | "muted" | "neutral";
const tones: Record<Tone, string> = {
  up: "bg-up/12 text-up border-up/30",
  down: "bg-down/12 text-down border-down/30",
  gold: "bg-gold/12 text-gold border-gold/30",
  accent: "bg-accent/12 text-accent border-accent/30",
  muted: "bg-white/5 text-muted border-line",
  neutral: "bg-white/6 text-soft border-line",
};
export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none", tones[tone], className)}>{children}</span>;
}

export function Stat({ label, value, tone, sub }: { label: string; value: ReactNode; tone?: "up" | "down" | "gold" | "accent"; sub?: string }) {
  const c = tone === "up" ? "text-up" : tone === "down" ? "text-down" : tone === "gold" ? "text-gold" : tone === "accent" ? "text-accent" : "text-white";
  return (
    <div className="min-w-0 rounded-xl border border-line bg-panel2 px-3 py-2">
      <div className="truncate text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className={cn("mt-0.5 truncate font-mono text-[15px] font-semibold", c)}>{value}</div>
      {sub && <div className="truncate text-[10px] text-muted">{sub}</div>}
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="animate-spin text-accent" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Loading({ label = "Loading…", lines = 0 }: { label?: string; lines?: number }) {
  return (
    <div className="fade-in flex flex-col gap-2 py-6">
      <div className="flex items-center justify-center gap-2 text-xs text-muted">
        <Spinner /> {label}
      </div>
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className="skeleton h-9" />
      ))}
    </div>
  );
}

export function ErrorBox({ title = "Data unavailable", message, onRetry, hint }: { title?: string; message: string; onRetry?: () => void; hint?: string }) {
  return (
    <div className="fade-in rounded-xl border border-down/30 bg-down/8 p-3 text-xs">
      <div className="flex items-center gap-2 font-semibold text-down">
        <span>⚠</span> {title}
      </div>
      <p className="mt-1 break-words leading-relaxed text-soft">{message}</p>
      {hint && <p className="mt-1 text-[11px] text-muted">{hint}</p>}
      {onRetry && (
        <button onClick={onRetry} className="mt-2 rounded-lg border border-down/40 px-3 py-1.5 text-[11px] font-semibold text-down active:scale-95">
          Retry
        </button>
      )}
    </div>
  );
}

export function Notice({ children, tone = "gold" }: { children: ReactNode; tone?: "gold" | "accent" | "down" }) {
  const t = tone === "gold" ? "border-gold/30 bg-gold/8 text-gold" : tone === "accent" ? "border-accent/30 bg-accent/8 text-accent" : "border-down/30 bg-down/8 text-down";
  return <div className={cn("rounded-xl border px-3 py-2 text-[11px] leading-relaxed", t)}>{children}</div>;
}

export function Empty({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="flex flex-col items-center gap-1 py-10 text-center">
      <div className="text-2xl opacity-60">◌</div>
      <div className="text-sm font-semibold text-soft">{title}</div>
      {sub && <div className="max-w-xs text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Seg<T extends string>({ value, onChange, options, className, small }: { value: T; onChange: (v: T) => void; options: { id: T; label: ReactNode }[]; className?: string; small?: boolean }) {
  return (
    <div className={cn("no-scrollbar flex gap-1 overflow-x-auto rounded-xl border border-line bg-panel2 p-1", className)}>
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "shrink-0 rounded-lg font-semibold transition active:scale-95",
            small ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs",
            value === o.id ? "bg-accent text-white shadow" : "text-muted hover:text-soft",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ active, onClick, children, tone = "accent" }: { active?: boolean; onClick?: () => void; children: ReactNode; tone?: "accent" | "up" | "gold" }) {
  const on = tone === "up" ? "border-up/50 bg-up/15 text-up" : tone === "gold" ? "border-gold/50 bg-gold/15 text-gold" : "border-accent/50 bg-accent/15 text-accent";
  return (
    <button onClick={onClick} className={cn("shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition active:scale-95", active ? on : "border-line bg-panel2 text-muted")}>
      {children}
    </button>
  );
}

export function Btn({ children, onClick, disabled, tone = "primary", className, type }: { children: ReactNode; onClick?: () => void; disabled?: boolean; tone?: "primary" | "ghost" | "danger"; className?: string; type?: "button" | "submit" }) {
  const t =
    tone === "primary" ? "bg-accent text-white hover:brightness-110" : tone === "danger" ? "bg-down/15 text-down border border-down/40" : "border border-line bg-panel2 text-soft hover:text-white";
  return (
    <button type={type ?? "button"} disabled={disabled} onClick={onClick} className={cn("inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-50", t, className)}>
      {children}
    </button>
  );
}

export function Dot({ tone }: { tone: "up" | "down" | "gold" | "muted" }) {
  const c = tone === "up" ? "bg-up" : tone === "down" ? "bg-down" : tone === "gold" ? "bg-gold" : "bg-muted";
  return <span className={cn("inline-block h-1.5 w-1.5 rounded-full", c, tone === "up" && "pulse-dot")} />;
}
