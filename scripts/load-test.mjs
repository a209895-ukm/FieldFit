// Load test: many candidates taking the assessment at the same time.
//
//   STAFF_EMAIL=you@example.com node scripts/load-test.mjs https://your-service.run.app 50
//
// Signs in (email code), invites N candidates across the six job roles, then runs all of them at once:
// open → start → 10 autosaves → voice upload (~300 KB) → submit. Finally loads the HR
// dashboard. Prints response times per step so you can show how the database copes.
// It adds test records named "Load test …" to the workspace; delete them afterwards if needed.

const base = (process.argv[2] ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const count = Number(process.argv[3] ?? 50);
const origin = new URL(base).origin;
const timings = {};
let failures = 0;

async function call(step, path, { cookie = "", data, raw, type } = {}) {
  const started = performance.now();
  const r = await fetch(base + path, {
    method: data === undefined && raw === undefined ? "GET" : "POST",
    headers: {
      Cookie: cookie,
      Origin: origin,
      ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(raw !== undefined ? { "Content-Type": type } : {}),
    },
    body: raw ?? (data === undefined ? undefined : JSON.stringify(data)),
  });
  const text = await r.text();
  (timings[step] ??= []).push(performance.now() - started);
  if (!r.ok) {
    failures++;
    throw new Error(`${step} ${r.status}: ${text.slice(0, 200)}`);
  }
  const cookies = r.headers.getSetCookie().map((s) => s.split(";")[0]);
  return {
    data: r.headers.get("content-type")?.includes("json")
      ? JSON.parse(text)
      : text,
    cookie: cookies.join("; "),
  };
}

// Sign in with an email code. STAFF_EMAIL is a staff account on the server; you type the code
// from your inbox (or, for local tests, it is read from FIELDFIT_TEST_CODES).
const staffEmail = process.env.STAFF_EMAIL;
if (!staffEmail) {
  console.error(
    "Set STAFF_EMAIL to your staff account, e.g. STAFF_EMAIL=you@example.com node scripts/load-test.mjs <url> 50",
  );
  process.exit(1);
}
await call("sign in", "/api/session/code", { data: { email: staffEmail } });
let code;
if (process.env.FIELDFIT_TEST_CODES) {
  const { readFileSync } = await import("node:fs");
  const mail = readFileSync(process.env.FIELDFIT_TEST_CODES, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l))
    .filter((m) => m.to === staffEmail)
    .at(-1);
  code = mail.text.match(/\b(\d{6})\b/)[1];
} else {
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  code = (
    await rl.question(`Enter the 6-digit code sent to ${staffEmail}: `)
  ).trim();
  rl.close();
}
const { cookie: staff } = await call("sign in", "/api/session/verify", {
  data: { email: staffEmail, code },
});
const roles = ["dsr", "me", "se", "rts", "asm", "sm"];
console.log(`Inviting ${count} test candidates on ${base} …`);
const invites = [];
for (let i = 0; i < count; i++) {
  const { data } = await call("invite", "/api/candidates", {
    cookie: staff,
    data: {
      name: `Load test ${i + 1}`,
      email: `loadtest${i + 1}@example.test`,
      language: "en",
      kind: "candidate",
      role: roles[i % roles.length],
    },
  });
  invites.push(data.path.replace("/assess/", "/api/assessment/"));
}

const audio = new Uint8Array(300_000).fill(7); // about a one-minute compressed reply
async function candidate(path) {
  const { data: test } = await call("open test", path);
  let code;
  if (test.emailCheck) {
    // Candidate start codes: only readable in local tests. On Cloud Run, run the load test with
    // CANDIDATE_EMAIL_CHECK=off for its duration (the test emails don't exist).
    if (!process.env.FIELDFIT_TEST_CODES)
      throw new Error(
        "Candidate email check is on. Set CANDIDATE_EMAIL_CHECK=off on the server for the load test.",
      );
    await call("start code", path + "/code", { data: {} });
    const { readFileSync } = await import("node:fs");
    const n = test.name.match(/\d+/)[0];
    const mail = readFileSync(process.env.FIELDFIT_TEST_CODES, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l))
      .filter((m) => m.to === `loadtest${n}@example.test`)
      .at(-1);
    code = mail.text.match(/\b(\d{6})\b/)[1];
  }
  const { cookie } = await call("start", path + "/start", {
    data: { language: "en", consent: true, ...(code ? { code } : {}) },
  });
  const answers = {};
  const written = {};
  let revision = 0;
  for (const [n, q] of test.questions.entries()) {
    if (q.format === "open")
      written[q.id] = "Load test written answer with enough detail to submit.";
    else answers[q.id] = 0;
    if (n % Math.ceil(test.questions.length / 10) === 0) {
      await call("autosave", path + "/save", {
        cookie,
        data: { answers, written, conversation: "", revision },
      });
      revision++;
    }
  }
  await call("voice upload", path + "/audio", {
    cookie,
    raw: audio,
    type: "audio/webm",
  });
  await call("submit", path + "/submit", {
    cookie,
    data: {
      answers,
      written,
      conversation:
        "I understand the delay was frustrating. I will check the order and agree a follow-up time.",
      communication: {
        mode: "voice",
        listening: {
          answers: Object.fromEntries(
            test.listening.questions.map((q) => [q.id, 0]),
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
      revision,
    },
  });
}

console.log(`Running ${count} candidates at the same time …`);
const started = performance.now();
const results = await Promise.allSettled(invites.map(candidate));
const seconds = ((performance.now() - started) / 1000).toFixed(1);
await call("dashboard", "/api/workspace", { cookie: staff });

const pct = (list, p) =>
  list.sort((a, b) => a - b)[
    Math.min(list.length - 1, Math.floor((p / 100) * list.length))
  ];
console.log(`\n${count} candidates finished in ${seconds} s`);
console.log("step           requests   median   95th pct    slowest");
for (const [step, list] of Object.entries(timings))
  console.log(
    step.padEnd(14),
    String(list.length).padStart(8),
    `${pct(list, 50).toFixed(0)} ms`.padStart(8),
    `${pct(list, 95).toFixed(0)} ms`.padStart(10),
    `${Math.max(...list).toFixed(0)} ms`.padStart(10),
  );
const completed = results.filter((r) => r.status === "fulfilled").length;
console.log(
  `\nCompleted: ${completed}/${count} candidates, failed requests: ${failures}`,
);
for (const r of results.filter((r) => r.status === "rejected").slice(0, 5))
  console.log("  ", r.reason.message);
process.exitCode = completed === count ? 0 : 1;
