import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { allowRateLimit, hashPassword, setSession } from "@/lib/security";

export async function POST(request: NextRequest) {
  try {
    if (!allowRateLimit(request, "register", 5, 10 * 60_000)) {
      return NextResponse.json(
        { success: false, message: "Çok fazla kayıt denemesi. Lütfen daha sonra tekrar deneyin." },
        { status: 429 }
      );
    }

    const body = await request.json();
    const { email, password, fullName, city, tcNo, bio } = body;

    if (!email || !password || !fullName) {
      return NextResponse.json(
        { success: false, message: "E-posta, şifre ve ad soyad zorunludur" },
        { status: 400 }
      );
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const d1 = await getD1();

    const existingUser: any = await d1
      .prepare('SELECT "id" FROM "User" WHERE "email" = ? LIMIT 1')
      .bind(normalizedEmail)
      .first();

    if (existingUser) {
      return NextResponse.json(
        { success: false, message: "Bu e-posta adresi zaten kayıtlı" },
        { status: 400 }
      );
    }

    const id = crypto.randomUUID();
    const hashedPassword = hashPassword(password);
    const now = new Date().toISOString();

    await d1
      .prepare(
        `INSERT INTO "User" (
          "id", "email", "password", "fullName", "city", "bio", "tcNo",
          "tcVerified", "paymentVerified", "role", "walletBalance", "escrowBalance",
          "rating", "totalReviews", "completedTasksCount", "isOnline", "darkMode",
          "createdAt", "updatedAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, 'user', 5000, 0, 5.0, 0, 0, 1, 0, ?, ?)`
      )
      .bind(
        id,
        normalizedEmail,
        hashedPassword,
        String(fullName).trim(),
        String(city || "").trim(),
        String(bio || "").trim(),
        String(tcNo || "").trim(),
        now,
        now
      )
      .run();

    const createdUser: any = await d1
      .prepare('SELECT * FROM "User" WHERE "id" = ? LIMIT 1')
      .bind(id)
      .first();

    const { password: _, ...userWithoutPassword } = createdUser;

    const response = NextResponse.json({
      success: true,
      user: userWithoutPassword,
    });
    return setSession(response, createdUser.id);
  } catch (error) {
    console.error("Register error:", error);
    return NextResponse.json(
      { success: false, message: "Kayıt olurken hata oluştu" },
      { status: 500 }
    );
  }
}
