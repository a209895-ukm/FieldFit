import { createDemoTransport } from "../lib/demo-api.js";
import { DEFAULT_RULES } from "../lib/assessment.js";
import { QUESTIONS as GENERAL_QUESTIONS } from "../lib/question-bank.js";
import { CLIENT_QUESTIONS } from "../lib/client-bank.js";
import { saveAudio, loadAudio, deleteAudio } from "./audio.js";
import { ConflictError } from "./database.js";
import {
  candidateCheck,
  emailHint,
  requireCandidateCode,
  sendCandidateCode,
  clearStaffCookie,
  cookieValue,
  demoAccounts,
  emailCodesEnabled,
  findUser,
  generalLimit,
  microsoftCallback,
  microsoftEnabled,
  microsoftStart,
  requestCode,
  staffCookie,
  staffEmail,
  verifyCode,
  withAccounts,
} from "./auth.js";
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
        users: [],
      };
  data.users = withAccounts(data.users ?? []);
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
  const type = (req.headers.get("content-type") ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  requireThat(AUDIO_TYPES.includes(type), 415, "Unsupported audio format.");
  const bytes = new Uint8Array(await req.arrayBuffer());
  requireThat(
    bytes.length > 0,
    400,
    "No audio was captured. Please try recording again.",
  );
  requireThat(
    bytes.length <= MAX_AUDIO,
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
  const type = String(r.doc.communication?.audio?.type ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const total = bytes.byteLength;
  const baseHeaders: Record<string, string> = {
    "Content-Type": AUDIO_TYPES.includes(type) ? type : "audio/webm",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const range = req.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match || (match[1] === "" && match[2] === ""))
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${total}` },
      });
    let start: number;
    let end: number;
    if (match[1] === "") {
      const suffix = Number(match[2]);
      if (!Number.isFinite(suffix) || suffix <= 0)
        return new Response(null, {
          status: 416,
          headers: { ...baseHeaders, "Content-Range": `bytes */${total}` },
        });
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === "" ? total - 1 : Math.min(Number(match[2]), total - 1);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total)
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${total}` },
      });
    const slice = bytes.subarray(start, end + 1);
    return new Response(new Uint8Array(slice), {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": String(slice.byteLength),
      },
    });
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...baseHeaders,
      "Content-Length": String(total),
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
    generalLimit(req);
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
    const users = ws.data.users ?? [];
    const field = (name: string) => {
      try {
        return String(JSON.parse(bodyText || "{}")[name] ?? "");
      } catch {
        return "";
      }
    };
    if (path[0] === "auth" && path[1] === "config" && method === "GET")
      return response({
        email: emailCodesEnabled,
        microsoft: microsoftEnabled,
        demoAccounts,
      });
    if (path[0] === "auth" && path[1] === "microsoft" && method === "GET")
      return path[2] === "callback"
        ? await microsoftCallback(req, url.origin, secure, users)
        : await microsoftStart(url.origin, secure);
    if (path[0] === "session") {
      if (method === "GET") {
        const user = findUser(await staffEmail(req), users);
        requireThat(user, 401, "Not signed in.");
        return response({ user });
      }
      if (path[1] === "logout")
        return response({ ok: true }, 200, {
          "Set-Cookie": clearStaffCookie(secure),
        });
      if (path[1] === "code")
        return response({
          message: await requestCode(req, field("email"), users),
        });
      if (path[1] === "verify") {
        const user = await verifyCode(
          req,
          field("email"),
          field("code"),
          users,
        );
        return response({ user }, 200, {
          "Set-Cookie": await staffCookie(user.email, secure),
        });
      }
      throw new HttpError(404, "Action not found.");
    }

    // Load only the records this request needs.
    let records: Record_[] = [];
    let audit: any[] = [];
    let candidate: Record_ | null = null;
    let sessionAlready = false;
    if (path[0] === "assessment") {
      candidate = await recordByToken(path[1]);
      sessionAlready = await requireCandidateSession(req, candidate);
      if (path[2] === "code" && method === "POST") {
        requireThat(candidateCheck, 404, "Action not found.");
        requireThat(
          !sessionAlready,
          409,
          "This assessment has already started.",
        );
        return response(await sendCandidateCode(req, candidate));
      }
      // Only the invited person can start: they must enter the code emailed to the invited address.
      if (
        path[2] === "start" &&
        method === "POST" &&
        candidateCheck &&
        !sessionAlready
      )
        await requireCandidateCode(req, candidate.id, field("code"));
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
    const transport = createDemoTransport(
      storage,
      Date.now,
      () =>
        path[0] === "assessment" || path[0] === "demo" ? null : email || "-",
      { demoAccounts },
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

    let resultBody: ArrayBuffer | string = await result.arrayBuffer();
    if (
      candidateCheck &&
      path[0] === "assessment" &&
      !path[2] &&
      method === "GET" &&
      result.ok &&
      candidate
    ) {
      // Tell the candidate page that starting needs the emailed code, and where it goes.
      const data = JSON.parse(new TextDecoder().decode(resultBody));
      data.emailCheck = data.status === "Invited";
      data.emailHint = emailHint(candidate.doc.email);
      resultBody = JSON.stringify(data);
    }
    const out = new Headers(result.headers);
    out.set("Cache-Control", "no-store");
    out.set("X-Content-Type-Options", "nosniff");
    for (const [k, v] of Object.entries(headers)) out.set(k, v);
    if (typeof resultBody === "string") out.delete("content-length");
    return new Response(resultBody, {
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
