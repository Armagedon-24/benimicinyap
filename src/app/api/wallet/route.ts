import { NextRequest, NextResponse } from "next/server";
import { getD1, omitPassword } from "@/lib/db";
import { requireUser } from "@/lib/security";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireUser(request);
    if (auth.response) return auth.response;

    const userId = auth.user!.id;
    const d1 = await getD1();

    const user = await d1
      .prepare('SELECT * FROM "User" WHERE "id" = ? LIMIT 1')
      .bind(userId)
      .first<Record<string, any>>();

    if (!user) {
      return NextResponse.json(
        { success: false, message: "Kullanıcı bulunamadı" },
        { status: 404 }
      );
    }

    const { results: transactions } = await d1
      .prepare('SELECT * FROM "Transaction" WHERE "userId" = ? ORDER BY "createdAt" DESC')
      .bind(userId)
      .all<Record<string, any>>();

    return NextResponse.json({
      success: true,
      user: omitPassword(user),
      walletBalance: Number(user.walletBalance ?? 0),
      escrowBalance: Number(user.escrowBalance ?? 0),
      transactions: transactions || [],
    });
  } catch (error) {
    console.error("Wallet GET error:", error);
    return NextResponse.json(
      { success: false, message: "Cüzdan bilgileri alınırken hata oluştu" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireUser(request);
    if (auth.response) return auth.response;

    const userId = auth.user!.id;
    const body = await request.json();
    const numericAmount = Number(body?.amount);

    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return NextResponse.json(
        { success: false, message: "Geçerli bir tutar girin" },
        { status: 400 }
      );
    }

    const d1 = await getD1();

    const existingUser = await d1
      .prepare('SELECT * FROM "User" WHERE "id" = ? LIMIT 1')
      .bind(userId)
      .first<Record<string, any>>();

    if (!existingUser) {
      return NextResponse.json(
        { success: false, message: "Kullanıcı bulunamadı" },
        { status: 404 }
      );
    }

    await d1
      .prepare(
        `UPDATE "User"
         SET "walletBalance" = "walletBalance" + ?,
             "updatedAt" = CURRENT_TIMESTAMP
         WHERE "id" = ?`
      )
      .bind(numericAmount, userId)
      .run();

    const txId = `txn_${crypto.randomUUID()}`;
    await d1
      .prepare(
        `INSERT INTO "Transaction" (
          "id", "userId", "amount", "type", "status", "createdAt"
        ) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
      )
      .bind(txId, userId, numericAmount, "wallet_load", "completed")
      .run();

    const updatedUser = await d1
      .prepare('SELECT * FROM "User" WHERE "id" = ? LIMIT 1')
      .bind(userId)
      .first<Record<string, any>>();

    const transaction = await d1
      .prepare('SELECT * FROM "Transaction" WHERE "id" = ? LIMIT 1')
      .bind(txId)
      .first<Record<string, any>>();

    return NextResponse.json({
      success: true,
      user: omitPassword(updatedUser),
      walletBalance: Number(updatedUser?.walletBalance ?? 0),
      escrowBalance: Number(updatedUser?.escrowBalance ?? 0),
      transaction,
    });
  } catch (error) {
    console.error("Wallet POST error:", error);
    return NextResponse.json(
      { success: false, message: "Cüzdana bakiye eklenirken hata oluştu" },
      { status: 500 }
    );
  }
}
