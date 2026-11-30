import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { requireUser } from "@/lib/security";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const city = searchParams.get("city") || "";
    const category = searchParams.get("category") || "";
    const query = searchParams.get("query") || "";

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (city) {
      conditions.push('t."city" = ?');
      params.push(city);
    }

    if (category) {
      conditions.push('t."category" = ?');
      params.push(category);
    }

    if (query) {
      const likeQuery = `%${query}%`;
      conditions.push('(t."title" LIKE ? OR t."description" LIKE ? OR t."district" LIKE ?)');
      params.push(likeQuery, likeQuery, likeQuery);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const d1 = await getD1();
    const { results } = await d1
      .prepare(
        `SELECT
          t.*,
          u."id" AS "req_id",
          u."fullName" AS "req_fullName",
          u."city" AS "req_city",
          u."rating" AS "req_rating",
          u."tcVerified" AS "req_tcVerified",
          u."completedTasksCount" AS "req_completedTasksCount",
          u."totalReviews" AS "req_totalReviews",
          u."role" AS "req_role"
        FROM "Task" t
        LEFT JOIN "User" u ON u."id" = t."requesterId"
        ${whereClause}
        ORDER BY t."createdAt" DESC`
      )
      .bind(...params)
      .all<Record<string, any>>();

    const tasks = (results || []).map((row) => ({
      ...row,
      requester: row.req_id
        ? {
            id: row.req_id,
            fullName: row.req_fullName,
            city: row.req_city,
            rating: row.req_rating,
            tcVerified: Boolean(row.req_tcVerified),
            completedTasksCount: row.req_completedTasksCount,
            totalReviews: row.req_totalReviews,
            role: row.req_role,
          }
        : null,
    }));

    return NextResponse.json({ success: true, tasks });
  } catch (error) {
    console.error("Tasks GET error:", error);
    return NextResponse.json(
      { success: false, message: "Görevler yüklenirken hata oluştu" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireUser(request);
    if (auth.response) return auth.response;

    const body = await request.json();
    const {
      title,
      description,
      city,
      district,
      category,
      fee,
      dueDate,
      latitude,
      longitude,
    } = body;

    const numFee = Number(fee);
    if (!title || !description || !city || !category || isNaN(numFee) || numFee <= 0) {
      return NextResponse.json(
        {
          success: false,
          message: "Geçersiz veya eksik alanlar. Görev ücreti 0'dan büyük bir sayı olmalıdır.",
        },
        { status: 400 }
      );
    }

    const d1 = await getD1();
    const user = await d1
      .prepare('SELECT * FROM "User" WHERE "id" = ? LIMIT 1')
      .bind(auth.user!.id)
      .first<Record<string, any>>();

    if (!user) {
      return NextResponse.json(
        { success: false, message: "Kullanıcı bulunamadı" },
        { status: 404 }
      );
    }

    if (Number(user.walletBalance) < numFee) {
      return NextResponse.json(
        {
          success: false,
          message: "Yetersiz bakiye. Lütfen cüzdanınıza para yükleyin.",
        },
        { status: 400 }
      );
    }

    const taskId = `task_${crypto.randomUUID()}`;
    const txnId = `txn_${crypto.randomUUID()}`;
    const lat = latitude !== undefined && latitude !== null && latitude !== "" ? Number(latitude) : 36.8841;
    const lng = longitude !== undefined && longitude !== null && longitude !== "" ? Number(longitude) : 30.7056;

    const debitResult = await d1
      .prepare(
        `UPDATE "User"
         SET "walletBalance" = "walletBalance" - ?,
             "escrowBalance" = "escrowBalance" + ?,
             "updatedAt" = CURRENT_TIMESTAMP
         WHERE "id" = ? AND "walletBalance" >= ?`
      )
      .bind(numFee, numFee, auth.user!.id, numFee)
      .run();

    const changes = Number((debitResult as { meta?: { changes?: number } })?.meta?.changes ?? 0);
    if (changes !== 1) {
      return NextResponse.json(
        {
          success: false,
          message: "Yetersiz bakiye. Lütfen cüzdanınıza para yükleyin.",
        },
        { status: 400 }
      );
    }

    try {
      await d1
        .prepare(
          `INSERT INTO "Task" (
            "id", "title", "description", "city", "district", "category",
            "fee", "dueDate", "latitude", "longitude", "requesterId",
            "createdAt", "updatedAt"
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
        )
        .bind(
          taskId,
          title,
          description,
          city,
          district || "",
          category,
          numFee,
          dueDate || "",
          lat,
          lng,
          auth.user!.id
        )
        .run();

      await d1
        .prepare(
          `INSERT INTO "Transaction" (
            "id", "userId", "taskId", "taskTitle", "amount", "type", "status", "createdAt"
          ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
        )
        .bind(txnId, auth.user!.id, taskId, title, numFee, "escrow_block", "completed")
        .run();
    } catch (insertError) {
      // Görev veya işlem kaydı başarısız olursa cüzdan bakiyesini geri al
      await d1
        .prepare(
          `UPDATE "User"
           SET "walletBalance" = "walletBalance" + ?,
               "escrowBalance" = "escrowBalance" - ?,
               "updatedAt" = CURRENT_TIMESTAMP
           WHERE "id" = ?`
        )
        .bind(numFee, numFee, auth.user!.id)
        .run();
      throw insertError;
    }

    const task = await d1
      .prepare('SELECT * FROM "Task" WHERE "id" = ? LIMIT 1')
      .bind(taskId)
      .first();

    return NextResponse.json({ success: true, task });
  } catch (error) {
    console.error("Tasks POST error:", error);
    return NextResponse.json(
      { success: false, message: "Görev oluşturulurken hata oluştu" },
      { status: 500 }
    );
  }
}
