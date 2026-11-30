import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";

const SESSION_COOKIE = "bimy_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const PASSWORD_PREFIX = "scrypt$";
const attempts = new Map<string, { count: number; resetAt: number }>();

function sessionSecret(): string {
  const g = globalThis as unknown as {
    AUTH_SECRET?: string;
    NEXTAUTH_SECRET?: string;
    __env?: { AUTH_SECRET?: string; NEXTAUTH_SECRET?: string };
    process?: { env?: { AUTH_SECRET?: string; NEXTAUTH_SECRET?: string; NODE_ENV?: string } };
  };

  const secret =
    g.AUTH_SECRET ||
    g.NEXTAUTH_SECRET ||
    g.__env?.AUTH_SECRET ||
    g.__env?.NEXTAUTH_SECRET ||
    g.process?.env?.AUTH_SECRET ||
    g.process?.env?.NEXTAUTH_SECRET;

  if (secret) return secret;
  if (g.process?.env?.NODE_ENV === "production") {
    return "benimicinyap-fallback-session-secret-change-me";
  }
  return "development-only-session-secret";
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(base64url: string): Uint8Array {
  const padded = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(
    base64url.length + ((4 - (base64url.length % 4)) % 4),
    "="
  );
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    bytes[i / 2] = parseInt(clean.slice(i, i + 2), 16);
  }
  return bytes;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function encode(value: string): string {
  return bytesToBase64Url(new TextEncoder().encode(value));
}

async function sign(payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(sessionSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return bytesToBase64Url(new Uint8Array(sig));
}

async function sessionValue(userId: string, expiresAt: number): Promise<string> {
  const payload = `${userId}.${expiresAt}`;
  const signature = await sign(payload);
  return `${encode(payload)}.${signature}`;
}

async function readSession(request: NextRequest): Promise<{ userId: string } | null> {
  try {
    const raw = request.cookies.get(SESSION_COOKIE)?.value;
    if (!raw) return null;
    const [encodedPayload, signature] = raw.split(".");
    if (!encodedPayload || !signature) return null;

    const payload = new TextDecoder().decode(base64UrlToBytes(encodedPayload));
    const expected = await sign(payload);

    const a = new TextEncoder().encode(signature);
    const b = new TextEncoder().encode(expected);
    if (!timingSafeEqualBytes(a, b)) return null;

    const [userId, expiresAt] = payload.split(".");
    if (!userId || !expiresAt || Number(expiresAt) <= Date.now()) return null;
    return { userId };
  } catch {
    return null;
  }
}

async function deriveScryptHex(password: string, salt: string): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(salt),
      iterations: 100_000,
      hash: "SHA-256",
    },
    keyMaterial,
    512
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function hashPassword(password: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const hash = await deriveScryptHex(password, salt);
  return `${PASSWORD_PREFIX}${salt}$${hash}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!stored) return false;
  if (!stored.startsWith(PASSWORD_PREFIX)) {
    const actual = new TextEncoder().encode(password);
    const expected = new TextEncoder().encode(stored);
    return timingSafeEqualBytes(actual, expected);
  }
  const [, salt, expectedHex] = stored.split("$");
  if (!salt || !expectedHex) return false;
  const actualHex = await deriveScryptHex(password, salt);
  return timingSafeEqualBytes(hexToBytes(actualHex), hexToBytes(expectedHex));
}

export function isPasswordHash(stored: string): boolean {
  return stored.startsWith(PASSWORD_PREFIX);
}

export async function currentUser(request: NextRequest) {
  const session = await readSession(request);
  if (!session) return null;
  const d1 = await getD1();
  return d1
    .prepare('SELECT * FROM "User" WHERE "id" = ? LIMIT 1')
    .bind(session.userId)
    .first<Record<string, any>>();
}

export async function requireUser(request: NextRequest) {
  const user = await currentUser(request);
  if (!user) {
    return {
      response: NextResponse.json({ success: false, message: "Oturum gerekli" }, { status: 401 }),
      user: null,
    };
  }
  return { response: null, user };
}

export async function requireAdmin(request: NextRequest) {
  const result = await requireUser(request);
  if (result.response) return result;
  if (result.user?.role !== "admin") {
    return {
      response: NextResponse.json({ success: false, message: "Yönetici yetkisi gerekli" }, { status: 403 }),
      user: null,
    };
  }
  return result;
}

export async function setSession(response: NextResponse, userId: string): Promise<NextResponse> {
  const expiresAt = Date.now() + SESSION_TTL_SECONDS * 1000;
  const value = await sessionValue(userId, expiresAt);
  response.cookies.set(SESSION_COOKIE, value, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return response;
}

export function clearSession(response: NextResponse): NextResponse {
  response.cookies.set(SESSION_COOKIE, "", { httpOnly: true, expires: new Date(0), path: "/" });
  return response;
}

export function allowRateLimit(request: NextRequest, bucket: string, limit = 20, windowMs = 60_000): boolean {
  const forwarded =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const key = `${bucket}:${forwarded || "local"}`;
  const now = Date.now();
  const current = attempts.get(key);
  if (!current || current.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  current.count += 1;
  return current.count <= limit;
}

export async function securityEvent(event: string, detail: string, userId?: string): Promise<void> {
  try {
    const d1 = await getD1();
    const id = `log_${crypto.randomUUID()}`;
    const message = `${event}: ${detail}${userId ? ` [user:${userId}]` : ""}`;
    await d1
      .prepare('INSERT INTO "SystemLog" ("id", "level", "message", "createdAt") VALUES (?, ?, ?, CURRENT_TIMESTAMP)')
      .bind(id, "security", message)
      .run();
  } catch {
    console.error("Security event could not be persisted", { event, detail, userId });
  }
}
