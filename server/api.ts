import { createDemoTransport } from "../lib/demo-api.js";
import { DEFAULT_RULES } from "../lib/assessment.js";
import { QUESTIONS as GENERAL_QUESTIONS } from "../lib/question-bank.js";
import { CLIENT_QUESTIONS } from "../lib/client-bank.js";
import { DEFAULT_USERS } from "../lib/session.js";
import { saveAudio, loadAudio, deleteAudio } from "./audio.js";
import { ConflictError } from "./database.js";
import { db, now, uid, token, hash, requireThat, HttpError } from "./access.js";

/**
 * The server runs the same business logic as the browser demo (lib/demo-api.ts): job roles,
 * blueprints, role question pools, client scoring and integrity flags, staff roles, hiring-manager
 * visibility, reviews, decisions, export and purge. Only storage differs: each request loads the
 * records it needs from the database, runs the shared logic on them, and writes back what changed,
 * with a version check so two people saving the same record at once can't overwrite each other.
 *
 * On top of that the server adds what a browser can't: hashed invitation tokens, binding a started
 * assessment to one browser (cookie), voice recordings in Cloud Storage, and the origin check.
 */
const WORKSPACE = "main";
const STATE_KEY = "fieldfit-pages-demo-v1";
const STAFF_COOKIE = "ff_staff";
const STAFF_HOURS = 12;
const AUDIO_TYPES = ["audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg"];
const MAX_AUDIO = 6_000_000;

type Record_ = {
  id: string;
  session_hash: string | null;
  version: number;
  doc: any;
};

function response(
  data: any,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

const cookieValue = (req: Request, name: string) =>
  (req.headers.get("cookie") ?? "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + "="))
    ?.slice(name.length + 1);

async function loadWorkspace() {
  const row: any = await db()
    .prepare("SELECT data, version FROM workspace_state WHERE id=?")
    .bind(WORKSPACE)
    .first();
  const data = row
    ? JSON.parse(row.data)
    : {
        settings: {
          rules: structuredClone(DEFAULT_RULES),
          questions: structuredClone([
            ...GENERAL_QUESTIONS,
            ...CLIENT_QUESTIONS,
          ]),
        },
        users: structuredClone(DEFAULT_USERS),
      };
  return { exists: Boolean(row), version: row?.version ?? 0, data };
}

const toRecord = (row: any): Record_ => ({
  id: row.id,
  session_hash: row.session_hash ?? null,
  version: Number(row.version),
  doc: JSON.parse(row.doc),
});

async function recordByToken(raw: string) {
  requireThat(
    /^[a-f0-9]{64}$/.test(raw),
    404,
    "This assessment link is not valid.",
  );
  const row = await db()
    .prepare("SELECT * FROM records WHERE token_hash=? AND workspace=?")
    .bind(await hash(raw), WORKSPACE)
    .first();
  requireThat(row, 404, "This assessment link is not valid.");
  return toRecord(row);
}

async function recordById(id: string) {
  const row = await db()
    .prepare("SELECT * FROM records WHERE id=? AND workspace=?")
    .bind(id, WORKSPACE)
    .first();
  requireThat(row, 404, "Candidate not found.");
  return toRecord(row);
}

async function allRecords() {
  const rows = await db()
    .prepare("SELECT * FROM records WHERE workspace=? ORDER BY created DESC")
    .bind(WORKSPACE)
    .all();
  return rows.results.map(toRecord);
}

async function recentAudit() {
  const rows = await db()
    .prepare(
      "SELECT id, actor, action, record, created FROM audit WHERE workspace=? ORDER BY created DESC LIMIT 80",
    )
    .bind(WORKSPACE)
    .all();
  return rows.results;
}

const enc = new TextEncoder();
let keyPromise: Promise<CryptoKey> | null = null;
/** Signing key for staff cookies: SESSION_SECRET, else derived from the database password. */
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
async function staffCookie(email: string, secure: boolean) {
  const expires = Date.now() + STAFF_HOURS * 3600000;
  const payload = Buffer.from(`${email}|${expires}`).toString("base64url");
  const sig = hex(
    await crypto.subtle.sign("HMAC", await signingKey(), enc.encode(payload)),
  );
  return (
    `${STAFF_COOKIE}=${payload}.${sig}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${STAFF_HOURS * 3600}` +
    (secure ? "; Secure" : "")
  );
}
const clearStaffCookie = (secure: boolean) =>
  `${STAFF_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` +
  (secure ? "; Secure" : "");
/** Email from a valid, unexpired staff cookie, or "". */
async function staffEmail(req: Request) {
  const value = cookieValue(req, STAFF_COOKIE);
  const [payload, sig] = (value ?? "").split(".");
  if (!payload || !/^[a-f0-9]{64}$/.test(sig ?? "")) return "";
  const ok = await crypto.subtle.verify(
    "HMAC",
    await signingKey(),
    Buffer.from(sig, "hex"),
    enc.encode(payload),
  );
  if (!ok) return "";
  const [email, expires] = Buffer.from(payload, "base64url")
    .toString()
    .split("|");
  return Number(expires) > Date.now() ? email.toLowerCase() : "";
}
/** The staff account for an email, including the demo accounts the demo always provides. */
function findUser(email: string, users: any[]) {
  if (!email) return null;
  const all = [
    ...users,
    ...DEFAULT_USERS.filter((d) => !users.some((u) => u.email === d.email)),
  ];
  return all.find((u) => u.email === email) ?? null;
}

/** The candidate's browser must hold the session cookie set when the assessment started. */
async function requireCandidateSession(req: Request, r: Record_) {
  if (!r.session_hash) return false;
  const value = cookieValue(req, "ff_" + r.id);
  requireThat(
    value && (await hash(value)) === r.session_hash,
    403,
    "This invitation has already been opened on another browser. Use the browser where you started.",
  );
  return true;
}

async function audioUpload(req: Request, raw: string) {
  const r = await recordByToken(raw);
  requireThat(
    await requireCandidateSession(req, r),
    403,
    "Start the assessment first.",
  );
  requireThat(
    r.doc.status === "In progress",
    409,
    "Assessment is already submitted.",
  );
  const type = (req.headers.get("content-type") ?? "").split(";")[0];
  requireThat(AUDIO_TYPES.includes(type), 415, "Unsupported audio format.");
  const bytes = new Uint8Array(await req.arrayBuffer());
  requireThat(
    bytes.length > 0 && bytes.length <= MAX_AUDIO,
    413,
    "The recording is too large. Keep your reply under two minutes.",
  );
  await saveAudio(r.id, bytes, type);
  await db().batch([auditInsert("Candidate", "recording.saved", r.id, now())]);
  return response({ id: "server", type });
}

async function audioDownload(req: Request, id: string) {
  const ws = await loadWorkspace();
  const user = findUser(await staffEmail(req), ws.data.users ?? []);
  requireThat(user, 401, "Sign in with a staff account first.");
  const r = await recordById(id);
  requireThat(
    user.role !== "manager" || r.doc.manager === user.email,
    404,
    "Candidate not found.",
  );
  const bytes = await loadAudio(r.id);
  if (!bytes)
    throw new HttpError(404, "No recording is stored for this candidate.");
  const type = String(r.doc.communication?.audio?.type ?? "").split(";")[0];
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": AUDIO_TYPES.includes(type) ? type : "audio/webm",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function auditInsert(
  actor: string,
  action: string,
  record: string | null,
  created: string,
  id = uid(),
) {
  return db()
    .prepare(
      "INSERT INTO audit(id,workspace,actor,action,record,detail,created) VALUES(?,?,?,?,?,?,?)",
    )
    .bind(id, WORKSPACE, actor, action, record, "{}", created);
}

export async function handle(req: Request) {
  try {
    const url = new URL(req.url);
    const path = url.pathname.slice("/api/".length).split("/");
    const method = req.method;
    if (method !== "GET")
      requireThat(
        req.headers.get("origin") === url.origin,
        403,
        "Request origin is not allowed.",
      );

    // Server-only endpoints.
    if (path[0] === "assessment" && path[2] === "audio" && method === "POST")
      return await audioUpload(req, path[1]);
    if (path[0] === "candidates" && path[2] === "audio" && method === "GET")
      return await audioDownload(req, path[1]);

    let bodyText: string | undefined;
    if (method === "POST") {
      bodyText = await req.text();
      requireThat(bodyText.length < 150000, 413, "Request is too large.");
      if (bodyText)
        requireThat(
          (req.headers.get("content-type") ?? "").includes("application/json"),
          415,
          "JSON body required.",
        );
    }

    const ws = await loadWorkspace();
    const secure = url.protocol === "https:";
    if (path[0] === "session" && method === "POST") {
      if (path[1] === "logout")
        return response({ ok: true }, 200, {
          "Set-Cookie": clearStaffCookie(secure),
        });
      let email = "";
      try {
        email = String(JSON.parse(bodyText || "{}").email ?? "")
          .trim()
          .toLowerCase();
      } catch {}
      const user = findUser(email, ws.data.users ?? []);
      requireThat(
        user,
        401,
        "No account for this email. Ask your Master Admin to add you.",
      );
      return response({ user }, 200, {
        "Set-Cookie": await staffCookie(user.email, secure),
      });
    }

    // Load only the records this request needs.
    let records: Record_[] = [];
    let audit: any[] = [];
    let candidate: Record_ | null = null;
    let sessionAlready = false;
    if (path[0] === "assessment") {
      candidate = await recordByToken(path[1]);
      sessionAlready = await requireCandidateSession(req, candidate);
      if (!sessionAlready && (method !== "GET" || path[2]))
        requireThat(path[2] === "start", 403, "Start the assessment first.");
      records = [candidate];
    } else if (path[0] === "candidates" && path[1]) {
      records = [await recordById(path[1])];
    } else if (["workspace", "export", "purge"].includes(path[0])) {
      records = await allRecords();
      if (path[0] === "workspace") audit = await recentAudit();
    }
    const before = new Map(records.map((r) => [r.id, JSON.stringify(r.doc)]));
    const auditBefore = new Set(audit.map((a) => a.id));

    let saved: any = null;
    const storage = {
      getItem: (key: string) =>
        key === STATE_KEY
          ? JSON.stringify({
              settings: ws.data.settings,
              users: ws.data.users,
              candidates: records.map((r) => r.doc),
              audit,
            })
          : null,
      setItem: (key: string, value: string) => {
        if (key === STATE_KEY) saved = JSON.parse(value);
      },
    };
    const email = await staffEmail(req);
    // No staff session must not count as "no session" (the demo treats that as the Master Admin).
    const transport = createDemoTransport(storage, Date.now, () =>
      path[0] === "assessment" || path[0] === "demo" ? null : email || "-",
    );
    const result = await transport(url.pathname, {
      method,
      body: bodyText || undefined,
    });

    const headers: Record<string, string> = {};
    if (saved) {
      const writes: any[] = [];
      const deletedAudio: string[] = [];
      const wsBefore = JSON.stringify({
        settings: ws.data.settings,
        users: ws.data.users,
      });
      const wsAfter = JSON.stringify({
        settings: saved.settings,
        users: saved.users,
      });
      if (wsAfter !== wsBefore)
        writes.push(
          ws.exists
            ? db()
                .prepare(
                  "UPDATE workspace_state SET data=?, version=version+1 WHERE id=? AND version=?",
                )
                .bind(wsAfter, WORKSPACE, ws.version)
                .expect(1)
            : db()
                .prepare(
                  "INSERT INTO workspace_state(id,data,version) VALUES(?,?,0)",
                )
                .bind(WORKSPACE, wsAfter),
        );
      const loaded = new Map(records.map((r) => [r.id, r]));
      const kept = new Set<string>();
      for (const doc of saved.candidates ?? []) {
        kept.add(doc.id);
        const old = loaded.get(doc.id);
        const json = JSON.stringify(doc);
        if (!old) {
          writes.push(
            db()
              .prepare(
                "INSERT INTO records(id,workspace,token_hash,session_hash,created,doc,version) VALUES(?,?,?,?,?,?,0)",
              )
              .bind(
                doc.id,
                WORKSPACE,
                await hash(doc.accessToken),
                null,
                doc.created,
                json,
              ),
          );
          continue;
        }
        if (json === before.get(doc.id)) continue;
        let sessionHash = old.session_hash;
        let tokenHash = await hash(doc.accessToken);
        if (doc.accessToken !== old.doc.accessToken) {
          sessionHash = null; // reissued link: the old browser no longer counts
          deletedAudio.push(doc.id);
        } else if (
          path[0] === "assessment" &&
          path[2] === "start" &&
          old.doc.status === "Invited" &&
          doc.status === "In progress"
        ) {
          const session = token();
          sessionHash = await hash(session);
          headers["Set-Cookie"] =
            `ff_${doc.id}=${session}; HttpOnly; SameSite=Strict; Path=/api/assessment/${path[1]}; Max-Age=604800` +
            (secure ? "; Secure" : "");
        }
        writes.push(
          db()
            .prepare(
              "UPDATE records SET doc=?, token_hash=?, session_hash=?, version=version+1 WHERE id=? AND version=?",
            )
            .bind(json, tokenHash, sessionHash, doc.id, old.version)
            .expect(1),
        );
      }
      for (const r of records)
        if (!kept.has(r.id)) {
          writes.push(
            db().prepare("DELETE FROM records WHERE id=?").bind(r.id),
          );
          deletedAudio.push(r.id);
        }
      if (path[0] === "purge")
        writes.push(
          db()
            .prepare("DELETE FROM audit WHERE workspace=? AND created<?")
            .bind(
              WORKSPACE,
              new Date(Date.now() - 180 * 86400000).toISOString(),
            ),
        );
      for (const a of saved.audit ?? [])
        if (!auditBefore.has(a.id))
          writes.push(
            auditInsert(a.actor, a.action, a.record ?? null, a.created, a.id),
          );
      if (writes.length) await db().batch(writes);
      for (const id of deletedAudio)
        await deleteAudio(id).catch((e) =>
          console.error("Could not delete recording", id, e),
        );
    }

    const out = new Headers(result.headers);
    out.set("Cache-Control", "no-store");
    out.set("X-Content-Type-Options", "nosniff");
    for (const [k, v] of Object.entries(headers)) out.set(k, v);
    return new Response(await result.arrayBuffer(), {
      status: result.status,
      headers: out,
    });
  } catch (e) {
    if (e instanceof HttpError) return response({ error: e.message }, e.status);
    if (e instanceof ConflictError)
      return response(
        {
          error:
            "Someone else saved this at the same time. Reload and try again.",
        },
        409,
      );
    console.error("FieldFit request failed", e);
    return response(
      { error: "Your data could not be loaded or saved. Please retry." },
      503,
    );
  }
}
