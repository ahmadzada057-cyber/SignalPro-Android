import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

/**
 * Lazy connection: nothing connects (and nothing throws) at import time, so `next build` works on
 * Vercel / GitHub without DATABASE_URL. The first real query creates the pool; a missing
 * DATABASE_URL then fails that request with a clear message.
 */
const g = globalThis as typeof globalThis & { __signalProPool?: Pool; __signalProDb?: NodePgDatabase };

export function getPool(): Pool {
  if (!g.__signalProPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set (add it in Vercel → Settings → Environment Variables)");
    // small pool: serverless functions open many short-lived instances
    g.__signalProPool = new Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
  }
  return g.__signalProPool;
}

export const pool = new Proxy({} as Pool, {
  get(_t, prop) {
    const p = getPool();
    const v = Reflect.get(p, prop, p);
    return typeof v === "function" ? v.bind(p) : v;
  },
});

export const db = new Proxy({} as NodePgDatabase, {
  get(_t, prop) {
    if (!g.__signalProDb) g.__signalProDb = drizzle(getPool());
    const d = g.__signalProDb;
    const v = Reflect.get(d, prop, d);
    return typeof v === "function" ? v.bind(d) : v;
  },
});
