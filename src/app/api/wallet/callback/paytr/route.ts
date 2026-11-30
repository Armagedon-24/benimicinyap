import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get("content-type") || "";
    let payload: Record<string, any> = {};

    if (contentType.includes("application/json")) {
      payload = await request.json();
    } else if (contentType.includes("application/x-www-form-urlencoded")) {
      const formData = await request.formData();
      formData.forEach((value, key) => {
        payload[key] = value;
      });
    } else {
      const text = await request.text();
      try {
        payload = JSON.parse(text);
      } catch {
        const params = new URLSearchParams(text);
        params.forEach((value, key) => {
          payload[key] = value;
        });
      }
    }

    const merchantOid = payload.merchant_oid || payload.transactionId;
    const status = payload.status;

    if (!merchantOid) {
      return new NextResponse("PAYTR notification failed: missing merchant_oid", { status: 400 });
    }

    const d1 = await getD1();
    const transaction = await d1
      .prepare('SELECT * FROM "Transaction" WHERE "id" = ? LIMIT 1')
      .bind(merchantOid)
      .first<Record<string, any>>();

    if (!transaction) {
      return new NextResponse("PAYTR notification failed: transaction not found", { status: 404 });
    }

    if (status === "success") {
      if (transaction.status !== "completed") {
        const claimResult = await d1
          .prepare(
            `UPDATE "Transaction"
             SET "status" = ?
             WHERE "id" = ? AND "status" = ?`
          )
          .bind("completed", merchantOid, "pending")
          .run();

        const claimedChanges = Number(
          (claimResult as { meta?: { changes?: number } })?.meta?.changes ?? 0
        );

        if (claimedChanges === 1) {
          const amount = Number(transaction.amount || 0);
          if (amount > 0 && transaction.userId) {
            await d1
              .prepare(
                `UPDATE "User"
                 SET "walletBalance" = "walletBalance" + ?,
                     "updatedAt" = CURRENT_TIMESTAMP
                 WHERE "id" = ?`
              )
              .bind(amount, transaction.userId)
              .run();
          }
        }
      }

      return new NextResponse("OK", { status: 200 });
    }

    if (transaction.status === "pending") {
      await d1
        .prepare('UPDATE "Transaction" SET "status" = ? WHERE "id" = ? AND "status" = ?')
        .bind("failed", merchantOid, "pending")
        .run();
    }

    return new NextResponse("OK", { status: 200 });
  } catch (error) {
    console.error("PayTR callback error:", error);
    return new NextResponse("PAYTR notification failed", { status: 500 });
  }
}
