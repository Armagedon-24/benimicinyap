import { getCloudflareContext } from "@opennextjs/cloudflare";
import { PrismaD1 } from "@prisma/adapter-d1";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";

export async function getDb(): Promise<PrismaClient> {
  const { env } = await getCloudflareContext({ async: true });
  const d1 = (env as { DB?: D1Database }).DB;

  if (!d1) {
    throw new Error("Cloudflare D1 'DB' binding bulunamadı. Workers > Bindings ayarını kontrol edin.");
  }

  const adapter = new PrismaD1(d1);
  return new PrismaClient({ adapter });
}

// Mevcut `db.user.findUnique(...)` çağrılarıyla uyumluluk için proxy
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    return async (..._args: unknown[]) => {
      throw new Error(
        `Doğrudan senkron db.${String(prop)} çağrısı yerine 'const prisma = await getDb();' kullanın.`
      );
    };
  },
});

export function omitPassword(user: any) {
  if (!user) return null;
  const { password, ...rest } = user;
  return rest;
}

function hashSeedPassword(password: string): string {
  const salt = crypto.createHash("sha256").update(`seed:${password}`).digest("hex").slice(0, 32);
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export async function clearStore(prisma?: PrismaClient) {
  const client = prisma ?? (await getDb());
  try {
    await client.review.deleteMany({});
    await client.systemLog.deleteMany({});
    await client.message.deleteMany({});
    await client.notification.deleteMany({});
    await client.transaction.deleteMany({});
    await client.bid.deleteMany({});
    await client.task.deleteMany({});
    await client.paymentCard.deleteMany({});
    await client.platformSetting.deleteMany({});
    await client.user.deleteMany({});
  } catch (error) {
    console.error("clearStore error:", error);
  }
}

export async function initStore(prisma?: PrismaClient) {
  const client = prisma ?? (await getDb());
  try {
    const userCount = await client.user.count();
    if (userCount > 0) return;

    const n = new Date();

    await client.user.create({
      data: {
        id: "user-admin",
        email: "hakan_varlik24@hotmail.com",
        password: hashSeedPassword("Hakan_1251"),
        fullName: "Sistem Yöneticisi",
        city: "Antalya",
        role: "admin",
        walletBalance: 50000,
        escrowBalance: 0,
        rating: 5.0,
        isOnline: true,
      },
    });

    await client.systemLog.create({
      data: {
        id: "log-1",
        level: "info",
        message: "Veritabanı bulut ortamı başarıyla dolduruldu.",
        createdAt: n,
      },
    });
  } catch (error) {
    console.error("initStore error:", error);
  }
}
