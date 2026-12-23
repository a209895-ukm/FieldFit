import { appendFile } from "node:fs/promises";
import { DEFAULT_USERS } from "../lib/session.js";
import { db, hash, HttpError, now, requireThat, token, uid } from "./access.js";

/**
 * Staff sign-in for the server version.
 *
 * - Email code: staff enter their email; if it belongs to an account, a 6-digit code is emailed.
 *   Codes expire after 10 minutes and allow 5 attempts. Responses never reveal whether an email
 *   has an account.
 * - Sign in with Microsoft (OpenID Connect, PKCE) when MS_CLIENT_ID / MS_CLIENT_SECRET are set.
 *   Only emails that already have a staff account can sign in.
 * - Signed, HttpOnly session cookie (12 hours). Removing a user ends their access at once,
 *   because every request checks the account still exists.
 * - Rate limits for code requests, code checks and Microsoft sign-ins are kept in the database,
 *   so they hold across Cloud Run instances.
 *
 * Settings (environment variables):
 *   ADMIN_EMAILS     comma-separated emails that are always Master Admins (bootstrap accounts)
 *   DEMO_ACCOUNTS    "on" keeps the demo accounts (admin@/hr@/manager@company.example); default off
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM   how sign-in codes are emailed
 *   MS_CLIENT_ID, MS_CLIENT_SECRET, MS_TENANT              Microsoft sign-in (tenant default "organizations")
 *   SESSION_SECRET   signing key for cookies (falls back to one derived from DB_PASS)
 *   FIELDFIT_TEST_CODES  local tests only: write codes to this file instead of emailing (refused on Cloud Run)
 */
const STAFF_COOKIE = "ff_staff";
const MS_COOKIE = "ff_ms";
const STAFF_HOURS = 12;
const CODE_MINUTES = 10;
const CODE_ATTEMPTS = 5;

export const demoAccounts = process.env.DEMO_ACCOUNTS === "on";
const adminEmails = (process.env.ADMIN_EMAILS ?? "")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter((e) => /^\S+@\S+\.\S+$/.test(e));
const testCodes =
  process.env.FIELDFIT_TEST_CODES && !process.env.K_SERVICE
    ? process.env.FIELDFIT_TEST_CODES
    : "";
const microsoft = {
  clientId: process.env.MS_CLIENT_ID ?? "",
  secret: process.env.MS_CLIENT_SECRET ?? "",
  tenant: process.env.MS_TENANT || "organizations",
};
export const microsoftEnabled = Boolean(microsoft.clientId && microsoft.secret);
const smtpReady = Boolean(process.env.SMTP_HOST && process.env.MAIL_FROM);
export const emailCodesEnabled = smtpReady || Boolean(testCodes);

/** Accounts: saved users, plus bootstrap admins, plus demo accounts only when switched on. */
export function withAccounts(users: any[]) {
  const list = (users ?? []).filter(
    (u) => demoAccounts || !DEFAULT_USERS.some((d) => d.email === u.email),
  );
  for (const email of adminEmails) {
    const existing = list.find((u) => u.email === email);
    if (existing) existing.role = "admin";
    else list.push({ email, name: email.split("@")[0], role: "admin" });
  }
  if (demoAccounts)
    for (const d of DEFAULT_USERS)
      if (!list.some((u) => u.email === d.email)) list.push({ ...d });
  return list;
}
export const findUser = (email: string, users: any[]) =>
  email ? (withAccounts(users).find((u) => u.email === email) ?? null) : null;

// ---- Cookies -------------------------------------------------------------------------------
const enc = new TextEncoder();
let keyPromise: Promise<CryptoKey> | null = null;
const signingKey = () =>
  (keyPromise ??= crypto.subtle.importKey(
    "raw",
    enc.encode(
      process.env.SESSION_SECRET ||
        "fieldfit-session:" + (process.env.DB_PASS ?? "local-development"),
    ),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  ));
const hex = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );
async function sign(value: string) {
  const payload = Buffer.from(value).toString("base64url");
  const sig = hex(
    await crypto.subtle.sign("HMAC", await signingKey(), enc.encode(payload)),
  );
  return `${payload}.${sig}`;
}
async function unsign(signed: string | undefined) {
  const [payload, sig] = (signed ?? "").split(".");
  if (!payload || !/^[a-f0-9]{64}$/.test(sig ?? "")) return null;
  const ok = await crypto.subtle.verify(
    "HMAC",
    await signingKey(),
    Buffer.from(sig, "hex"),
    enc.encode(payload),
  );
  return ok ? Buffer.from(payload, "base64url").toString() : null;
}
export const cookieValue = (req: Request, name: string) =>
  (req.headers.get("cookie") ?? "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + "="))
    ?.slice(name.length + 1);
const cookie = (
  name: string,
  value: string,
  maxAge: number,
  secure: boolean,
  path = "/",
) =>
  `${name}=${value}; HttpOnly; SameSite=Lax; Path=${path}; Max-Age=${maxAge}` +
  (secure ? "; Secure" : "");

export async function staffCookie(email: string, secure: boolean) {
  const expires = Date.now() + STAFF_HOURS * 3600000;
  return cookie(
    STAFF_COOKIE,
    await sign(`${email}|${expires}`),
    STAFF_HOURS * 3600,
    secure,
  );
}
export const clearStaffCookie = (secure: boolean) =>
  cookie(STAFF_COOKIE, "", 0, secure);
/** Email from a valid, unexpired staff cookie, or "". */
export async function staffEmail(req: Request) {
  const value = await unsign(cookieValue(req, STAFF_COOKIE));
  if (!value) return "";
  const [email, expires] = value.split("|");
  return Number(expires) > Date.now() ? email.toLowerCase() : "";
}

// ---- Rate limits ---------------------------------------------------------------------------
export function clientIp(req: Request) {
  return (
    (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "local"
  );
}
/** Allow `limit` events per `minutes` for this key; records the attempt. */
async function limit(key: string, max: number, minutes: number) {
  const since = new Date(Date.now() - minutes * 60000).toISOString();
  const row: any = await db()
    .prepare("SELECT COUNT(*) AS n FROM rate_events WHERE key=? AND created>?")
    .bind(key, since)
    .first();
  requireThat(
    Number(row?.n ?? 0) < max,
    429,
    "Too many attempts. Please wait a few minutes and try again.",
  );
  await db()
    .prepare("INSERT INTO rate_events(id,key,created) VALUES(?,?,?)")
    .bind(uid(), key, now())
    .run();
  if (Math.random() < 0.05)
    await db()
      .prepare("DELETE FROM rate_events WHERE created<?")
      .bind(new Date(Date.now() - 86400000).toISOString())
      .run();
}

/** Simple per-instance limit for all API traffic, per IP and minute. */
const windows = new Map<string, { start: number; count: number }>();
const perMinute = Number(process.env.RATE_LIMIT_PER_MIN ?? 1200);
export function generalLimit(req: Request) {
  const ip = clientIp(req);
  const t = Date.now();
  const w = windows.get(ip);
  if (!w || t - w.start > 60000) windows.set(ip, { start: t, count: 1 });
  else if (++w.count > perMinute)
    throw new HttpError(429, "Too many requests. Please slow down and retry.");
  if (windows.size > 10000)
    for (const [k, v] of windows) if (t - v.start > 60000) windows.delete(k);
}

// ---- Audit ---------------------------------------------------------------------------------
async function audit(actor: string, action: string, detail: any = {}) {
  await db()
    .prepare(
      "INSERT INTO audit(id,workspace,actor,action,record,detail,created) VALUES(?,?,?,?,?,?,?)",
    )
    .bind(uid(), "main", actor, action, null, JSON.stringify(detail), now())
    .run();
}

// ---- Email codes ---------------------------------------------------------------------------
const codeHash = (email: string, code: string) =>
  hash(
    `${email}|${code}|${process.env.SESSION_SECRET ?? process.env.DB_PASS ?? ""}`,
  );

let transporter: any = null;
async function sendMail(
  to: string,
  subject: string,
  text: string,
  html: string,
) {
  if (testCodes) {
    await appendFile(testCodes, JSON.stringify({ to, text }) + "\n");
    return;
  }
  if (!transporter) {
    const { default: nodemailer } = await import("nodemailer");
    const port = Number(process.env.SMTP_PORT ?? 587);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
    });
  }
  await transporter.sendMail({
    from: process.env.MAIL_FROM,
    to,
    subject,
    text,
    html,
  });
}

/** Store a fresh 6-digit code for `key` (replacing any earlier one) and return it. */
async function issueCode(key: string) {
  const code = String(
    100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000),
  );
  await db().batch([
    db().prepare("DELETE FROM login_codes WHERE email=?").bind(key),
    db()
      .prepare(
        "INSERT INTO login_codes(email,code_hash,expires,attempts) VALUES(?,?,?,0)",
      )
      .bind(
        key,
        await codeHash(key, code),
        new Date(Date.now() + CODE_MINUTES * 60000).toISOString(),
      ),
  ]);
  return code;
}
/** True if `code` matches; counts wrong tries and deletes the code after 5 or on success. */
async function checkCode(key: string, rawCode: string) {
  const code = String(rawCode ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return false;
  const row: any = await db()
    .prepare("SELECT * FROM login_codes WHERE email=?")
    .bind(key)
    .first();
  if (!row) return false;
  if (Date.parse(row.expires) <= Date.now()) {
    await db().prepare("DELETE FROM login_codes WHERE email=?").bind(key).run();
    return false;
  }
  if ((await codeHash(key, code)) !== row.code_hash) {
    await db()
      .prepare(
        Number(row.attempts) + 1 >= CODE_ATTEMPTS
          ? "DELETE FROM login_codes WHERE email=?"
          : "UPDATE login_codes SET attempts=attempts+1 WHERE email=?",
      )
      .bind(key)
      .run();
    return false;
  }
  await db().prepare("DELETE FROM login_codes WHERE email=?").bind(key).run();
  return true;
}

// ---- Candidate email check ------------------------------------------------------------------
/** On unless CANDIDATE_EMAIL_CHECK=off, and only when codes can be emailed. */
export const candidateCheck =
  emailCodesEnabled && process.env.CANDIDATE_EMAIL_CHECK !== "off";
export function emailHint(email: string) {
  const [name, domain] = String(email).split("@");
  if (!domain) return "";
  return `${name.slice(0, 2)}${"•".repeat(Math.max(1, name.length - 2))}@${domain}`;
}
/** Email a start code to the invited candidate's address. */
export async function sendCandidateCode(
  req: Request,
  record: { id: string; doc: any },
) {
  requireThat(
    record.doc.status === "Invited",
    409,
    "This assessment has already started.",
  );
  // Generous per network: candidates on one office Wi-Fi share an IP. The per-link limits
  // (3 codes per 15 minutes, 5 tries each) are what stop guessing.
  await limit("cand-ip:" + clientIp(req), 200, 15);
  await limit("cand:" + record.id, 3, 15);
  const code = await issueCode("cand:" + record.id);
  await sendMail(
    record.doc.email,
    `Your FieldFit assessment code: ${code}`,
    `Your code to start the FieldFit assessment is ${code}.\n\nIt expires in ${CODE_MINUTES} minutes. If you didn't request it, ignore this email.`,
    `<p>Your code to start the FieldFit assessment is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>It expires in ${CODE_MINUTES} minutes. If you didn't request it, ignore this email.</p>`,
  );
  await audit("Candidate", "candidate.code.sent", { record: record.id });
  return { emailHint: emailHint(record.doc.email) };
}
/** Throws unless the candidate entered the right code. */
export async function requireCandidateCode(
  req: Request,
  recordId: string,
  code: string,
) {
  await limit("cand-verify-ip:" + clientIp(req), 400, 15);
  if (!(await checkCode("cand:" + recordId, code))) {
    await audit("Candidate", "candidate.code.wrong", { record: recordId });
    throw new HttpError(
      400,
      "That code is wrong or has expired. Request a new code.",
    );
  }
}

const GENERIC_SENT =
  "If this email has a FieldFit staff account, a sign-in code is on its way. Check your inbox and junk folder.";

export async function requestCode(
  req: Request,
  rawEmail: string,
  users: any[],
) {
  requireThat(
    emailCodesEnabled,
    503,
    "Email sign-in isn't set up on this server yet.",
  );
  const email = rawEmail.trim().toLowerCase();
  requireThat(
    /^\S+@\S+\.\S+$/.test(email),
    400,
    "Enter a valid email address.",
  );
  await limit("code-ip:" + clientIp(req), 10, 15);
  await limit("code-email:" + email, 3, 15);
  const user = findUser(email, users);
  if (!user) {
    await audit("Unknown", "signin.code.unknown-email", { email });
    return GENERIC_SENT;
  }
  const code = await issueCode(email);
  await sendMail(
    email,
    `Your FieldFit sign-in code: ${code}`,
    `Your FieldFit sign-in code is ${code}.\n\nIt expires in ${CODE_MINUTES} minutes. If you didn't try to sign in, ignore this email — nobody can sign in without this code.`,
    `<p>Your FieldFit sign-in code is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>It expires in ${CODE_MINUTES} minutes. If you didn't try to sign in, ignore this email — nobody can sign in without this code.</p>`,
  );
  await audit(user.name ?? email, "signin.code.sent", { email });
  return GENERIC_SENT;
}

export async function verifyCode(
  req: Request,
  rawEmail: string,
  rawCode: string,
  users: any[],
) {
  const email = rawEmail.trim().toLowerCase();
  const code = String(rawCode ?? "").replace(/\s/g, "");
  await limit("verify-ip:" + clientIp(req), 20, 15);
  const fail = "That code is wrong or has expired. Request a new code.";
  if (!(await checkCode(email, code))) {
    await audit("Unknown", "signin.code.wrong", { email });
    throw new HttpError(400, fail);
  }
  const user = findUser(email, users);
  requireThat(user, 400, fail);
  await audit(user.name ?? email, "signin.success", {
    email,
    method: "email-code",
  });
  return user;
}

// ---- Microsoft sign-in (OpenID Connect + PKCE) ---------------------------------------------
const msBase = () =>
  `https://login.microsoftonline.com/${encodeURIComponent(microsoft.tenant)}/oauth2/v2.0`;
const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  Buffer.from(
    bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
  ).toString("base64url");

export async function microsoftStart(origin: string, secure: boolean) {
  requireThat(microsoftEnabled, 404, "Microsoft sign-in isn't set up.");
  const state = token();
  const nonce = token();
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(
    await crypto.subtle.digest("SHA-256", enc.encode(verifier)),
  );
  const params = new URLSearchParams({
    client_id: microsoft.clientId,
    response_type: "code",
    redirect_uri: origin + "/api/auth/microsoft/callback",
    response_mode: "query",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  const flow = await sign(
    JSON.stringify({ state, nonce, verifier, exp: Date.now() + 600000 }),
  );
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${msBase()}/authorize?${params}`,
      "Set-Cookie": cookie(MS_COOKIE, flow, 600, secure, "/api/auth/microsoft"),
      "Cache-Control": "no-store",
    },
  });
}

export async function microsoftCallback(
  req: Request,
  origin: string,
  secure: boolean,
  users: any[],
) {
  const url = new URL(req.url);
  const back = (query: string, session?: string) => {
    const headers = new Headers({
      Location: origin + "/login?" + query,
      "Cache-Control": "no-store",
    });
    headers.append(
      "Set-Cookie",
      cookie(MS_COOKIE, "", 0, secure, "/api/auth/microsoft"),
    );
    if (session) headers.append("Set-Cookie", session);
    return new Response(null, { status: 302, headers });
  };
  try {
    requireThat(microsoftEnabled, 404, "Microsoft sign-in isn't set up.");
    await limit("ms-ip:" + clientIp(req), 20, 15);
    const flowRaw = await unsign(cookieValue(req, MS_COOKIE));
    const flow = flowRaw ? JSON.parse(flowRaw) : null;
    requireThat(
      flow &&
        flow.exp > Date.now() &&
        url.searchParams.get("state") === flow.state,
      400,
      "Sign-in expired. Please try again.",
    );
    const code = url.searchParams.get("code");
    requireThat(code, 400, "Microsoft sign-in was cancelled.");
    const res = await fetch(`${msBase()}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: microsoft.clientId,
        client_secret: microsoft.secret,
        grant_type: "authorization_code",
        code,
        redirect_uri: origin + "/api/auth/microsoft/callback",
        code_verifier: flow.verifier,
      }),
    });
    const tokens: any = await res.json().catch(() => ({}));
    requireThat(res.ok && tokens.id_token, 400, "Microsoft sign-in failed.");
    // The ID token comes straight from Microsoft's token endpoint over TLS, authenticated with our
    // client secret, so its claims are trusted after these checks (OpenID Connect Core 3.1.3.7).
    const claims = JSON.parse(
      Buffer.from(
        String(tokens.id_token).split(".")[1],
        "base64url",
      ).toString(),
    );
    requireThat(
      claims.aud === microsoft.clientId &&
        claims.nonce === flow.nonce &&
        Number(claims.exp) * 1000 > Date.now() &&
        /^https:\/\/login\.microsoftonline\.com\/[^/]+\/v2\.0$/.test(
          claims.iss,
        ),
      400,
      "Microsoft sign-in could not be verified.",
    );
    const email = String(claims.email || claims.preferred_username || "")
      .trim()
      .toLowerCase();
    const user = findUser(email, users);
    if (!user) {
      await audit("Unknown", "signin.microsoft.no-account", { email });
      return back("error=no-account");
    }
    await audit(user.name ?? email, "signin.success", {
      email,
      method: "microsoft",
    });
    return back("signed-in=1", await staffCookie(user.email, secure));
  } catch (e) {
    return back(
      "error=" +
        encodeURIComponent(
          e instanceof HttpError ? e.message : "Microsoft sign-in failed.",
        ),
    );
  }
}
