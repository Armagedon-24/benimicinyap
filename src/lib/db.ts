import { getCloudflareContext } from "@opennextjs/cloudflare";

export interface D1DatabaseLike {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
      run<T = Record<string, unknown>>(): Promise<{ success: boolean; results?: T[]; meta?: unknown }>;
      all<T = Record<string, unknown>>(): Promise<{ success: boolean; results: T[] }>;
    };
  };
}

export async function getD1(): Promise<D1DatabaseLike> {
  const { env } = await getCloudflareContext({ async: true });
  const db = (env as { DB?: D1DatabaseLike }).DB;

  if (!db) {
    throw new Error("Cloudflare D1 'DB' binding bulunamadı. Workers > Bindings ayarını kontrol edin.");
  }

  return db;
}

export function omitPassword(user: any) {
  if (!user) return null;
  const { password, ...rest } = user;
  return rest;
}
