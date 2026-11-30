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

  const dbBinding = g.DB ?? g.__env?.DB ?? g.process?.env?.DB;

  if (!dbBinding) {
    throw new Error(
      "Cloudflare D1 'DB' binding bulunamadı. Workers > Bindings ayarında 'DB' bağlamasının tanımlı olduğunu kontrol edin."
    );
  }

  return dbBinding;
}

// Eski betik/modüllerle uyumluluk için dışa aktarılan db nesnesi
export const db: any = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === "then") return undefined;
      return new Proxy(
        {},
        {
          get(_modelTarget, method) {
            return async (..._args: unknown[]) => {
              throw new Error(
                `Doğrudan db.${String(prop)}.${String(method)}() çağrısı yerine getD1() ile D1 sorgusu kullanın.`
              );
            };
          },
        }
      );
    },
  }
);

export function omitPassword(user: any) {
  if (!user) return null;
  const { password, ...rest } = user;
  return rest;
}
