// End-to-end checks for the Node server. Start it with test sign-in codes and the demo accounts:
//   FIELDFIT_TEST_CODES=/tmp/codes.txt DEMO_ACCOUNTS=on ADMIN_EMAILS=boss@example.test npm start
//   FIELDFIT_TEST_CODES=/tmp/codes.txt node --experimental-strip-types scripts/test-server.mjs [http://127.0.0.1:5173]
// Uses fictional data only. Works against SQLite (local) or PostgreSQL (DB_SOCKET/DB_HOST set).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDemoTransport } from "../lib/demo-api.ts";
import {
  roleById,
  BLUEPRINTS,
  DEFAULT_MAX_WARNINGS,
} from "../lib/client-config.ts";

const base = (process.argv[2] ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const origin = new URL(base).origin;
let checks = 0;
const ok = (value, message) => {
  assert.ok(value, message);
  checks++;
};
const eq = (a, b, message) => {
  assert.deepEqual(a, b, message);
  checks++;
};

async function call(
  path,
  { cookie = "", data, raw, type, from = origin, method } = {},
) {
  const r = await fetch(base + path, {
    method:
      method ?? (data === undefined && raw === undefined ? "GET" : "POST"),
    headers: {
      Cookie: cookie,
      Origin: from,
      ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(raw !== undefined ? { "Content-Type": type } : {}),
    },
    body: raw ?? (data === undefined ? undefined : JSON.stringify(data)),
  });
  const text = await r.text();
  const cookies = r.headers
    .getSetCookie()
    .map((s) => s.split(";")[0])
    .filter((s) => !s.endsWith("="));
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: r.status, body, cookie: cookies.join("; ") };
}
const codesFile = process.env.FIELDFIT_TEST_CODES;
assert.ok(
  codesFile,
  "Set FIELDFIT_TEST_CODES to the same file the server writes codes to.",
);
const codes = () => {
  try {
    return readFileSync(codesFile, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const lastCode = (email) => {
  const mail = codes()
    .filter((m) => m.to === email)
    .at(-1);
  return mail ? mail.text.match(/\b(\d{6})\b/)[1] : null;
};
const signIn = async (email) => {
  const sent = await call("/api/session/code", { data: { email } });
  eq(
    sent.status,
    200,
    "code requested for " + email + ": " + JSON.stringify(sent.body),
  );
  const r = await call("/api/session/verify", {
    data: { email, code: lastCode(email) },
  });
  eq(r.status, 200, "sign in " + email + ": " + JSON.stringify(r.body));
  return r.cookie;
};

// Sign-in security
const config = (await call("/api/auth/config")).body;
eq(config.email, true, "email codes enabled");
eq(
  (await call("/api/session", { data: { email: "admin@company.example" } }))
    .status,
  404,
  "no sign-in without a code",
);
const before = codes().length;
const unknown = await call("/api/session/code", {
  data: { email: "nobody@example.test" },
});
eq(unknown.status, 200, "unknown email gets the same answer");
eq(codes().length, before, "no code sent to an unknown email");
await call("/api/session/code", { data: { email: "manager@company.example" } });
const real = lastCode("manager@company.example");
const wrong = String((Number(real) + 1) % 1000000).padStart(6, "0");
for (let i = 0; i < 5; i++)
  eq(
    (
      await call("/api/session/verify", {
        data: { email: "manager@company.example", code: wrong },
      })
    ).status,
    400,
    "wrong code rejected",
  );
eq(
  (
    await call("/api/session/verify", {
      data: { email: "manager@company.example", code: real },
    })
  ).status,
  400,
  "code dies after 5 wrong tries",
);
const boss = await signIn("boss@example.test");
eq(
  (await call("/api/session", { cookie: boss })).body.user.role,
  "admin",
  "ADMIN_EMAILS account is a Master Admin",
);
const loggedOut = await call("/api/session/logout", { cookie: boss, data: {} });
eq(loggedOut.status, 200, "sign out");

// Staff sign-in
eq((await call("/api/workspace")).status, 401, "workspace needs sign-in");
const admin = await signIn("admin@company.example");
const hr = await signIn("hr@company.example");
const manager = await signIn("manager@company.example");
eq(
  (await call("/api/workspace", { cookie: "ff_staff=forged.0000" })).status,
  401,
  "forged cookie rejected",
);
const ws = (await call("/api/workspace", { cookie: admin })).body;
eq(ws.user.role, "admin", "admin role");
eq(
  (
    await call("/api/candidates", {
      cookie: admin,
      data: { name: "x" },
      from: "https://evil.example",
    })
  ).status,
  403,
  "origin check",
);

// Invitations follow the job role's blueprint, exactly like the browser demo
const memory = new Map();
const reference = createDemoTransport(
  {
    getItem: (k) => memory.get(k) ?? null,
    setItem: (k, v) => memory.set(k, v),
  },
  Date.now,
  () => "admin@company.example",
);
async function expectedCount(role) {
  const inv = await (
    await reference("/api/candidates", {
      method: "POST",
      body: JSON.stringify({
        name: "Ref",
        email: "ref@example.test",
        language: "en",
        kind: "candidate",
        role,
      }),
    })
  ).json();
  return inv.path;
}
const invite = async (cookie, role, name, extra = {}) => {
  const r = await call("/api/candidates", {
    cookie,
    data: {
      name,
      email: name.toLowerCase().replace(/\W+/g, ".") + "@example.test",
      language: "en",
      kind: "candidate",
      role,
      ...extra,
    },
  });
  eq(r.status, 200, "invite " + name + ": " + JSON.stringify(r.body));
  return {
    id: r.body.id,
    api: r.body.path.replace("/assess/", "/api/assessment/"),
  };
};
eq(
  (
    await call("/api/candidates", {
      cookie: manager,
      data: {
        name: "No",
        email: "no@example.test",
        language: "en",
        kind: "candidate",
      },
    })
  ).status,
  403,
  "manager cannot invite",
);

const entry = await invite(hr, "me", "Entry Candidate", {
  manager: "manager@company.example",
});
const senior = await invite(hr, "sm", "Senior Candidate");
const entryTest = (await call(entry.api)).body;
const seniorTest = (await call(senior.api)).body;
eq(entryTest.roleTitle, roleById("me").title, "role title kept");
eq(entryTest.level, "Entry", "entry level");
eq(entryTest.minutes, BLUEPRINTS.Entry.minutes, "entry time limit");
eq(seniorTest.level, "Senior", "senior level");
eq(seniorTest.minutes, BLUEPRINTS.Senior.minutes, "senior time limit");
ok(
  entryTest.questions.every((q) => !("points" in q)),
  "answer keys hidden from candidates",
);
// Same question counts as the browser demo for the same role
const refEntry = await (
  await reference(
    "/api/assessment/" + (await expectedCount("me")).split("/").at(-1),
  )
).json();
const refSenior = await (
  await reference(
    "/api/assessment/" + (await expectedCount("sm")).split("/").at(-1),
  )
).json();
eq(
  entryTest.questions.length,
  refEntry.questions.length,
  "entry question count matches demo",
);
eq(
  seniorTest.questions.length,
  refSenior.questions.length,
  "senior question count matches demo",
);
eq(
  seniorTest.questions.filter((q) => q.format === "open").length,
  refSenior.questions.filter((q) => q.format === "open").length,
  "senior open-ended count matches demo",
);
console.log(
  `  Entry test: ${entryTest.questions.length} questions; Senior: ${seniorTest.questions.length} (${seniorTest.questions.filter((q) => q.format === "open").length} open-ended)`,
);

// Candidate session is bound to one browser
eq(
  (
    await call(entry.api + "/save", {
      data: { answers: {}, conversation: "", revision: 0 },
    })
  ).status,
  403,
  "must start first",
);
// Only the invited person can start: a code goes to the invited email address
const preview = (await call(entry.api)).body;
eq(preview.emailCheck, true, "start needs the emailed code");
ok(
  preview.emailHint.endsWith("@example.test") &&
    !preview.emailHint.startsWith("entry.candidate"),
  "email shown only partly",
);
eq(
  (
    await call(entry.api + "/start", {
      data: { language: "en", consent: true },
    })
  ).status,
  400,
  "a forwarded link can't start without the code",
);
eq(
  (await call(entry.api + "/code", { data: {} })).status,
  200,
  "start code sent",
);
const entryEmail = "entry.candidate@example.test";
const entryCode = lastCode(entryEmail);
ok(entryCode, "code emailed to the invited address");
eq(
  (
    await call(entry.api + "/start", {
      data: {
        language: "en",
        consent: true,
        code: String((Number(entryCode) + 1) % 1000000).padStart(6, "0"),
      },
    })
  ).status,
  400,
  "wrong start code rejected",
);
eq(
  (
    await call(entry.api + "/start", {
      data: { language: "en", consent: false, code: entryCode },
    })
  ).status,
  400,
  "consent required",
);
await call(entry.api + "/code", { data: {} });
const started = await call(entry.api + "/start", {
  data: { language: "en", consent: true, code: lastCode(entryEmail) },
});
eq(started.status, 200, "start");
const candidate = started.cookie;
ok(candidate.startsWith("ff_"), "candidate cookie set");
eq((await call(entry.api)).status, 403, "other browser blocked");
eq(
  (
    await call(entry.api + "/start", {
      data: { language: "en", consent: true },
    })
  ).status,
  403,
  "second start from another browser blocked",
);

// Two saves at the same moment with the same revision: exactly one wins
const answers = Object.fromEntries(entryTest.questions.map((q) => [q.id, 0]));
const race = await Promise.all(
  [0, 1].map(() =>
    call(entry.api + "/save", {
      cookie: candidate,
      data: { answers, conversation: "draft", revision: 0 },
    }),
  ),
);
eq(
  race.map((r) => r.status).sort(),
  [200, 409],
  "concurrent saves: one succeeds, one is told to reload",
);

// Voice reply
const audio = new Uint8Array(4096).fill(7);
eq(
  (await call(entry.api + "/audio", { raw: audio, type: "audio/webm" })).status,
  403,
  "audio needs the candidate's browser",
);
eq(
  (
    await call(entry.api + "/audio", {
      cookie: candidate,
      raw: new Uint8Array([1]),
      type: "text/plain",
    })
  ).status,
  415,
  "audio type checked",
);
eq(
  (
    await call(entry.api + "/audio", {
      cookie: candidate,
      raw: new Uint8Array(0),
      type: "audio/webm",
    })
  ).status,
  400,
  "empty audio rejected with 400",
);
eq(
  (
    await call(entry.api + "/audio", {
      cookie: candidate,
      raw: audio,
      type: "audio/webm; codecs=opus",
    })
  ).status,
  200,
  "audio stored",
);
const current = (await call(entry.api, { cookie: candidate })).body;
const submit = await call(entry.api + "/submit", {
  cookie: candidate,
  data: {
    answers,
    conversation:
      "I understand the delay was frustrating. I will check the order and agree a follow-up time.",
    communication: {
      mode: "voice",
      listening: {
        answers: Object.fromEntries(
          current.listening.questions.map((q) => [q.id, 0]),
        ),
        plays: 1,
      },
      metrics: {
        durationSec: 40,
        units: 90,
        pace: 135,
        longPauses: 0,
        attempts: 1,
        transcribed: true,
      },
      audio: { id: "server", type: "audio/webm" },
    },
    revision: current.revision,
  },
});
eq(submit.status, 200, "submit: " + JSON.stringify(submit.body));
eq(submit.body.status, "Completed", "completed");

// Tab switches: after the allowed warnings the next switch submits
const switcher = await invite(hr, "dsr", "Tab Switcher");
await call(switcher.api + "/code", { data: {} });
const s2 = (
  await call(switcher.api + "/start", {
    data: {
      language: "en",
      consent: true,
      code: lastCode("tab.switcher@example.test"),
    },
  })
).cookie;
let last;
for (let i = 0; i <= DEFAULT_MAX_WARNINGS; i++)
  last = (await call(switcher.api + "/event", { cookie: s2, data: {} })).body;
eq(last.status, "Completed", "auto-submitted after too many tab switches");

// Staff views: hiring manager sees only assigned candidates
const all = (await call("/api/workspace", { cookie: hr })).body.candidates;
const mine = (await call("/api/workspace", { cookie: manager })).body
  .candidates;
eq(all.length, 3, "HR sees all three");
eq(
  mine.map((c) => c.name),
  ["Entry Candidate"],
  "manager sees only the assigned candidate",
);
const done = all.find((c) => c.id === entry.id);
eq(done.scores.length, 6, "six capability scores");
ok(Array.isArray(done.flags), "integrity flags computed");
eq(done.roleTitle, roleById("me").title, "role in staff view");
ok(done.accessToken, "personal link available to staff");
eq(
  all.find((c) => c.id === switcher.id).autoSubmitted,
  "tab switches",
  "auto-submit reason recorded",
);

// Recording playback for staff, not for unassigned managers
const play = await fetch(base + "/api/candidates/" + entry.id + "/audio", {
  headers: { Cookie: hr },
});
eq(play.status, 200, "HR can play the recording");
eq(play.headers.get("accept-ranges"), "bytes", "audio advertises byte ranges");
eq(play.headers.get("content-length"), "4096", "audio sends content-length");
eq((await play.arrayBuffer()).byteLength, 4096, "recording intact");
const partial = await fetch(base + "/api/candidates/" + entry.id + "/audio", {
  headers: { Cookie: hr, Range: "bytes=0-99" },
});
eq(partial.status, 206, "audio supports range requests");
eq(
  partial.headers.get("content-range"),
  "bytes 0-99/4096",
  "audio sends content-range",
);
eq((await partial.arrayBuffer()).byteLength, 100, "partial slice intact");
const badRange = await fetch(base + "/api/candidates/" + entry.id + "/audio", {
  headers: { Cookie: hr, Range: "bytes=5000-" },
});
eq(badRange.status, 416, "unsatisfiable range rejected");
eq(
  (await call("/api/candidates/" + senior.id + "/audio", { cookie: manager }))
    .status,
  404,
  "manager can't reach unassigned candidates",
);

// Review, decision, export, users, permissions
eq(
  (
    await call("/api/candidates/" + entry.id + "/review", {
      cookie: manager,
      data: {
        ratings: [3, 3, 3, 3],
        notes: "Clear, polite and specific reply.",
      },
    })
  ).status,
  200,
  "manager review",
);
eq(
  (
    await call("/api/candidates/" + entry.id + "/decision", {
      cookie: manager,
      data: { decision: "Interview", reason: "Strong judgement scores." },
    })
  ).status,
  200,
  "decision",
);
eq(
  (
    await call("/api/candidates/" + entry.id + "/reissue", {
      cookie: manager,
      data: {},
    })
  ).status,
  403,
  "manager cannot reissue",
);
const csv = await call("/api/export", { cookie: hr, data: {} });
eq(csv.status, 200, "export");
ok(
  String(csv.body).includes("Job role") &&
    String(csv.body).includes(roleById("me").title),
  "CSV has job roles",
);
eq(
  (
    await call("/api/users", {
      cookie: hr,
      data: { email: "new@example.test", name: "New HR", role: "hr" },
    })
  ).status,
  403,
  "only admin manages users",
);
eq(
  (
    await call("/api/users", {
      cookie: admin,
      data: { email: "new.hr@example.test", name: "New HR", role: "hr" },
    })
  ).status,
  200,
  "admin adds a user",
);
const newHr = await signIn("new.hr@example.test");
eq(
  (await call("/api/workspace", { cookie: newHr })).body.user.role,
  "hr",
  "new user can sign in with their role",
);
eq(
  (await call("/api/purge", { cookie: hr, data: {} })).status,
  403,
  "only admin purges",
);

// Reissue gives a new link and frees the old browser
const reissued = await call("/api/candidates/" + senior.id + "/reissue", {
  cookie: hr,
  data: {},
});
eq(reissued.status, 200, "reissue");
eq((await call(senior.api)).status, 404, "old link stops working");
eq(
  (await call(reissued.body.path.replace("/assess/", "/api/assessment/")))
    .status,
  200,
  "new link works",
);

console.log(
  `PASS: ${checks} server checks — email-code sign-in (unknown emails, wrong codes, rate limits, bootstrap admin), candidate start codes, staff roles, job-role blueprints matching the demo, one-browser sessions, simultaneous saves, voice upload and playback, tab-switch auto-submit, manager visibility, review, decision, export, users, purge and reissue.`,
);
