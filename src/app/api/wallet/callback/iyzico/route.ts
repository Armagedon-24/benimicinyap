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

    const transactionId =
      payload.transactionId ||
      payload.conversationId ||
      payload.paymentId ||
      request.nextUrl.searchParams.get("transactionId");

    if (!transactionId) {
      return NextResponse.json(
        { success: false, message: "İşlem kimliği eksik" },
        { status: 400 }
      );
    }

    const d1 = await getD1();
    const transaction = await d1
      .prepare('SELECT * FROM "Transaction" WHERE "id" = ? LIMIT 1')
      .bind(transactionId)
      .first<Record<string, any>>();

    if (!transaction) {
      return NextResponse.json(
        { success: false, message: "İşlem bulunamadı" },
        { status: 404 }
      );
    }

    if (transaction.status === "completed") {
      return NextResponse.json({ success: true, status: "completed" });
    }

    // Kendi iyzico doğrulama kontrolünüzü buraya uyarlayın
    const paymentFailed =
      payload.status === "failure" ||
      payload.paymentStatus === "FAILURE" ||
      Boolean(payload.errorCode);

    if (paymentFailed) {
      await d1
        .prepare('UPDATE "Transaction" SET "status" = ? WHERE "id" = ? AND "status" = ?')
        .bind("failed", transactionId, "pending")
        .run();

      return NextResponse.json(
        { success: false, status: "failed", message: payload.errorMessage || "Ödeme başarısız" },
        { status: 400 }
      );
    }

    const claimResult = await d1
      .prepare(
        `UPDATE "Transaction"
         SET "status" = ?
         WHERE "id" = ? AND "status" = ?`
      )
      .bind("completed", transactionId, "pending")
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

    return NextResponse.json({ success: true, status: "completed" });
  } catch (error) {
    console.error("iyzico callback error:", error);
    return NextResponse.json(
      { success: false, message: "Ödeme geri bildirimi işlenirken hata oluştu" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return POST(request);
}
