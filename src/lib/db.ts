export interface D1StatementResult<T = Record<string, unknown>> {
  first<R = T>(colName?: string): Promise<R | null>;
  run<R = T>(): Promise<{ success: boolean; results?: R[]; meta?: { changes?: number } & Record<string, unknown> }>;
  all<R = T>(): Promise<{ success: boolean; results: R[] }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1StatementResult & {
    bind(...values: unknown[]): D1StatementResult;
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

export async function clearStore() {
  try {
    const d1 = await getD1();
    const tables = [
      "Review",
      "SystemLog",
      "Message",
      "Notification",
      "Transaction",
      "Bid",
      "Task",
      "PaymentCard",
      "PlatformSetting",
      "User",
    ];
    for (const table of tables) {
      await d1.prepare(`DELETE FROM "${table}"`).run();
    }
  } catch (error) {
    console.error("clearStore error:", error);
  }
}

export async function initStore() {
  try {
    const d1 = await getD1();
    const existing = await d1
      .prepare('SELECT COUNT(*) as count FROM "User"')
      .first<{ count: number }>();
    if (existing && Number(existing.count) > 0) return;

    await d1
      .prepare(
        `INSERT OR IGNORE INTO "User" ("id", "email", "password", "fullName", "city", "role", "walletBalance", "escrowBalance", "rating", "isOnline", "createdAt", "updatedAt")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
      )
      .bind(
        "user-admin",
        "hakan_varlik24@hotmail.com",
        "Hakan_1251",
        "Sistem Yöneticisi",
        "Antalya",
        "admin",
        50000,
        0,
        5.0,
        1
      )
      .run();
  } catch (error) {
    console.error("initStore error:", error);
  }
}
