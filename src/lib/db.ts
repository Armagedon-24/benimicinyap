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
  const g = globalThis as unknown as {
    DB?: D1DatabaseLike;
    __env?: { DB?: D1DatabaseLike };
    process?: { env?: { DB?: D1DatabaseLike } };
  };

  const db = g.DB ?? g.__env?.DB ?? g.process?.env?.DB;

  if (!db) {
    throw new Error(
      "Cloudflare D1 'DB' binding bulunamadı. Workers > Bindings ayarında 'DB' bağlamasının tanımlı olduğunu kontrol edin."
    );
  }

  return db;
}

export function omitPassword(user: any) {
  if (!user) return null;
  const { password, ...rest } = user;
  return rest;
}
