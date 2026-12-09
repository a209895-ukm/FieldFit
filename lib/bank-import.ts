import type { Question } from "./assessment";
import { JOB_ROLES } from "./client-config.ts";

const CAP_PREFIX = ["NUM", "LOG", "SJT", "PS", "SLR", "DDL"];
const CAP_MATCH = ["numerical", "logical", "situational", "problem", "self", "digital"];
const FORMATS: Record<string, Question["format"]> = {
  "single correct answer": "single",
  "weighted judgement": "weighted",
  "open-ended (written / spoken)": "open",
};

/**
 * Reads rows laid out like tab "4. Your Questions" of the FieldFit Question Bank Input Form:
 * Capability | Job level | Format | Real? | Scenario | Question | Option A | Score A | ... | Option D | Score D |
 * Open-ended: what a strong answer must include | Related sample file | Notes.
 * Columns are found by their header text, so an "Item ID" column before them is optional.
 */
export function questionsFromRows(
  rows: unknown[][],
  existing: Question[],
  options: { role?: string | null; sheet?: string } = {},
) {
  const text = (v: unknown) => (v == null ? "" : String(v).trim());
  const headerIndex = rows.findIndex((r) =>
    r.some((c) => text(c).toLowerCase() === "capability"),
  );
  if (headerIndex < 0)
    throw Error(
      'No "Capability" header found. Use the "4. Your Questions" layout from the Question Bank Input Form.',
    );
  const header = rows[headerIndex].map((c) => text(c).toLowerCase());
  const col = (start: string) => header.findIndex((h) => h.startsWith(start));
  const at = {
    cap: col("capability"),
    level: col("job level"),
    format: col("format"),
    scenario: col("scenario"),
    question: col("question to"),
    rubric: col("open-ended"),
    source: col("related sample"),
    notes: col("notes"),
    options: ["a", "b", "c", "d"].map((l) => [col("option " + l), col("score " + l)]),
  };
  if ([at.cap, at.level, at.format, at.question].some((i) => i < 0))
    throw Error("Missing columns: Capability, Job level, Format and Question to the candidate are required.");
  const counters = new Map<string, number>();
  for (const q of existing) {
    const m = q.id.match(/^([A-Z]+-[A-Z]+-[A-Z]+?)(\d+)$/);
    if (m) counters.set(m[1], Math.max(counters.get(m[1]) ?? 0, Number(m[2])));
  }
  // Skip rows already in the bank, so importing the same file twice adds nothing.
  const seen = new Set(existing.map((q) => dupeKey(q.prompt.en, q.level, q.roles)));
  const role = options.role ? JOB_ROLES.find((r) => r.id === options.role) : null;
  const where = options.sheet ? `${options.sheet}, row` : "Row";
  const questions: Question[] = [];
  const skipped: string[] = [];
  rows.slice(headerIndex + 1).forEach((r, n) => {
    const row = n + headerIndex + 2;
    const label = `${where} ${row}`;
    const capText = text(r[at.cap]).toLowerCase();
    const prompt = text(r[at.question]);
    if (!capText || !prompt) return;
    if (r.some((c) => text(c).toUpperCase() === "EXAMPLE")) return;
    const cap = CAP_MATCH.findIndex((m) => capText.startsWith(m));
    const level = text(r[at.level]) as Question["level"];
    const format = FORMATS[text(r[at.format]).toLowerCase()];
    if (cap < 0 || !["Entry", "Junior", "Senior"].includes(level ?? "") || !format) {
      skipped.push(`${label}: check capability, job level and format`);
      return;
    }
    const choices: string[] = [];
    const points: number[] = [];
    if (format !== "open") {
      for (const [o, sc] of at.options) {
        const option = text(r[o]);
        const score = Number(r[sc]);
        if (option && Number.isFinite(score)) {
          choices.push(option);
          points.push(Math.round(score * 100));
        }
      }
      if (choices.length < 2 || points.some((p) => p < -200 || p > 100)) {
        skipped.push(`${label}: needs 2-4 options with scores between -2 and 1`);
        return;
      }
    }
    if (role && role.level !== level) {
      skipped.push(`${label}: job level ${level} does not match ${role.title.split(" (")[0]} (${role.level})`);
      return;
    }
    const scenario = at.scenario >= 0 ? text(r[at.scenario]) : "";
    const full = clean(scenario ? scenario + "\n\n" + prompt : prompt);
    const roles = role ? [role.id] : undefined;
    const dupe = dupeKey(full, level, roles);
    if (seen.has(dupe)) {
      skipped.push(`${label}: already in the bank`);
      return;
    }
    seen.add(dupe);
    const key = `TRB-${CAP_PREFIX[cap]}-${role ? role.id.toUpperCase() : level![0]}`;
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    const rubric = at.rubric >= 0 ? text(r[at.rubric]) : "";
    questions.push({
      id: key + next,
      cap,
      prompt: { en: full, ms: full, zh: full },
      options: { en: choices.map(clean), ms: choices.map(clean), zh: choices.map(clean) },
      points,
      explanation:
        format === "open"
          ? "Rubric: " + rubric
          : format === "single"
            ? "Correct: " + choices[points.indexOf(Math.max(...points))] + "."
            : "Weighted judgement: " +
              points.map((p, i) => `${"ABCD"[i]} ${(p / 100).toFixed(1)}`).join("; ") +
              ".",
      enabled: true,
      level,
      ...(roles ? { roles } : {}),
      format,
      translated: false,
      source: at.source >= 0 ? text(r[at.source]) || null : null,
      rubric: rubric || null,
      client: true,
    });
  });
  return { questions, skipped };
}

const dupeKey = (prompt: string, level?: string, roles?: string[]) =>
  [level ?? "", (roles ?? []).join(","), prompt.replace(/\s+/g, " ").trim().toLowerCase()].join("|");

/** Candidates see the TCP Red Bull Malaysia name only (client rule). */
const clean = (t: string) => t.replace(/\bYee Lee( Marketing( Sdn\.? Bhd\.?)?)?/gi, "TCP Red Bull");

/**
 * Matches a worksheet name to a job role, e.g. "Merchandiser" -> ME, "Asst Sales Mgr (GT)" -> ASM.
 * Returns null for sheets that are not role pools (instructions, templates).
 */
export function roleFromSheet(name: string): string | null {
  const n = name.toLowerCase().trim();
  // A role code counts only on its own or in brackets ("ME", "Merchandiser (ME)"), so "Read me" is not a pool.
  const code = (c: string) => n === c || n.includes(`(${c})`);
  if (/merchandis/.test(n) || code("me")) return "me";
  if (/roving/.test(n) || code("rts")) return "rts";
  if (/ass(istan)?t\.? sales/.test(n) || code("asm")) return "asm";
  if (/sales (rep|representative)/.test(n) || code("dsr")) return "dsr";
  if (/sales exec/.test(n) || code("se")) return "se";
  if (/sales (manager|mgr)/.test(n) || code("sm")) return "sm";
  return null;
}

/**
 * Reads a whole workbook. A file with one sheet per job role (FieldFit_QuestionPools.xlsx) tags each
 * question with that role; otherwise the client form's "4. Your Questions" tab (or the first sheet) is read by level.
 */
export function questionsFromSheets(sheets: { name: string; rows: unknown[][] }[], existing: Question[]) {
  const pools = sheets.filter((s) => roleFromSheet(s.name));
  const questions: Question[] = [];
  const skipped: string[] = [];
  const byRole: Record<string, number> = {};
  if (pools.length) {
    for (const s of pools) {
      const role = roleFromSheet(s.name)!;
      const r = questionsFromRows(s.rows, [...existing, ...questions], { role, sheet: s.name });
      questions.push(...r.questions);
      skipped.push(...r.skipped);
      byRole[role] = (byRole[role] ?? 0) + r.questions.length;
    }
  } else {
    const form = sheets.find((s) => s.name.trim().toLowerCase() === "4. your questions") ?? sheets[0];
    if (!form) throw Error("The file has no worksheets.");
    const r = questionsFromRows(form.rows, existing);
    questions.push(...r.questions);
    skipped.push(...r.skipped);
  }
  return { questions, skipped, byRole };
}
