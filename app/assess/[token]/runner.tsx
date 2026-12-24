import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Calculator as CalcIcon,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileText,
  Globe2,
  Keyboard,
  Lock,
  Mic,
  MonitorSmartphone,
  PlayCircle,
  Save,
  ShieldCheck,
  TimerReset,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LANGS, ROLEPLAY, type Lang } from "@/lib/assessment";
import { apiFetch } from "@/lib/client-api";
import { BRAND, CANDIDATE_LANGUAGES_ON, DEFAULT_MAX_WARNINGS, questionSeconds } from "@/lib/client-config";
import type { Communication } from "@/lib/communication";
import { DOCS, docKind, figureParts, splitPrompt } from "@/lib/exhibits";
import { pageUrl } from "@/lib/navigation";
import { PRACTICE_ROUND } from "@/lib/practice";
import { saveAudio } from "@/lib/audio-store";
import { advanceGuide, useGuide } from "../../demo-guide-state";
import { CandidateNextStep, WalkthroughResults } from "../../candidate-journey";
import { BrandMark } from "../../login";
import { QuestionVisual } from "../../question-visual";
import { Calculator } from "./calculator";
import { copy, extra, ui } from "./copy";
import { ListeningClip, VoiceRecorder } from "./voice";

const MAX_ATTEMPTS = 2;
const emptyComm = (mode: "voice" | "typed"): Communication => ({ mode, listening: { answers: {}, plays: 0 } });
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;
type Stage = "welcome" | "ready" | "practice" | "practiceDone";
type Lock = { kind: "switches" | "time"; n: number };

/**
 * Candidate assessment: welcome → rules and consent → practice round with a short tour →
 * timed assessment (forward only) → listening and spoken task → review and submit.
 */
export default function Assessment({ token }: { token: string }) {
  const guide = useGuide();
  const demo = token === "demo";
  const [data, setData] = useState<any>(null);
  const [lang, setLang] = useState<Lang>("en");
  const [stage, setStage] = useState<Stage>("welcome");
  const [consent, setConsent] = useState(false);
  const [startCode, setStartCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [written, setWritten] = useState<Record<string, string>>({});
  const [timedOut, setTimedOut] = useState<string[]>([]);
  const [conversation, setConversation] = useState("");
  const [comm, setComm] = useState<Communication>(emptyComm("voice"));
  const [clip, setClip] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [saved, setSaved] = useState(true);
  const [warning, setWarning] = useState<null | { n: number; max: number; practice?: boolean }>(null);
  const [switches, setSwitches] = useState(0);
  const [lock, setLock] = useState<Lock | null>(null);
  const [qLeft, setQLeft] = useState<number | null>(null);
  const [calcOpen, setCalcOpen] = useState(false);
  const [confirmStart, setConfirmStart] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [practiceScore, setPracticeScore] = useState<number | null>(null);
  const locked = useRef(false);
  const t = ui[lang];
  const c = copy[lang];
  const x = extra[lang];

  const questions: any[] = data?.questions ?? [];
  const total = questions.length;
  const listening = data?.listening ?? null;
  const voiceTask = !!data?.speaking;
  const LISTEN = listening ? total : -1;
  const SPEAK = total + (listening ? 1 : 0);
  const REVIEW = SPEAK + 1;
  const maxWarnings = data?.maxWarnings ?? DEFAULT_MAX_WARNINGS;
  const inTest = data?.status === "In progress" && !lock;
  const complete = data?.status === "Completed";

  async function request(action = "", body?: any) {
    const res = await apiFetch(demo ? "/api/demo" : "/api/assessment/" + token + (action ? "/" + action : ""), {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const d: any = await res.json();
    if (!res.ok) throw Error(d.error);
    return d;
  }
  async function load() {
    try {
      setError("");
      const d = await request();
      setData(d);
      setLang(CANDIDATE_LANGUAGES_ON ? (d.language ?? "en") : "en");
      setAnswers(d.answers ?? {});
      setWritten(d.written ?? {});
      setTimedOut(d.timedOut ?? []);
      setConversation(d.conversation ?? "");
      setComm(d.communication ?? emptyComm(d.speaking ? "voice" : "typed"));
      setRevision(d.revision ?? 0);
      setSwitches(d.switches ?? 0);
      if (d.status === "Completed" && d.autoSubmitted === "tab switches") setLock({ kind: "switches", n: d.switches ?? 0 });
      const first = (d.questions ?? []).findIndex(
        (q: any) =>
          !(d.timedOut ?? []).includes(q.id) &&
          (q.format === "open" ? String(d.written?.[q.id] ?? "").trim().length < 20 : d.answers?.[q.id] === undefined),
      );
      setIndex(first >= 0 ? first : (d.questions ?? []).length);
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
  }, [token]);
  useEffect(() => {
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = "en";
    };
  }, [lang]);

  /* ---------------------------------------------------------------- overall timer */
  useEffect(() => {
    if (!inTest || !data?.started) return;
    let warned = false;
    const tick = () => {
      const left = Math.max(0, Math.ceil((Date.parse(data.started) + data.minutes * 60000 - Date.now()) / 1000));
      setSeconds(left);
      if (left <= 300 && left > 0 && !warned) {
        warned = true;
        toast.warning(ui[lang].fiveMin);
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [inTest, data?.started]);
  useEffect(() => {
    if (inTest && data?.started && seconds === 0) timeUp();
    if (!inTest) setSeconds(null);
  }, [seconds, inTest]);

  async function timeUp() {
    if (demo) {
      setData({ ...data, status: "Completed" });
      return;
    }
    await save("save");
    await load(); // the record completes itself once the time limit has passed
    setLock({ kind: "time", n: 0 });
  }

  /* ---------------------------------------------------- tab and window switches */
  const practising = !complete && data?.status !== "In progress" && stage === "practice";
  useEffect(() => {
    if (!inTest && !practising) return;
    // Leaving the tab (visibilitychange) or clicking into another window (blur) counts once;
    // events within 1.5 s are one switch.
    let last = 0;
    const title = document.title;
    const report = async () => {
      if (Date.now() - last < 1500) return;
      last = Date.now();
      if (practising) {
        setWarning({ n: 0, max: maxWarnings, practice: true });
        return;
      }
      if (demo) {
        const n = switches + 1;
        setSwitches(n);
        if (n > maxWarnings) {
          setLock({ kind: "switches", n });
          setData((d: any) => ({ ...d, status: "Completed" }));
        } else setWarning({ n, max: maxWarnings });
        return;
      }
      try {
        const r = await request("event", {});
        setSwitches(r.switches);
        if (r.status === "Completed") {
          setLock({ kind: "switches", n: r.switches });
          setData((d: any) => ({ ...d, status: "Completed" }));
        } else setWarning({ n: r.switches, max: r.max });
      } catch {
        /* the next save reports connection problems */
      }
    };
    const visibility = () => {
      if (document.hidden) {
        document.title = ui[lang].leftTitle;
        report();
      } else document.title = title;
    };
    const blur = () => report();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", blur);
    return () => {
      document.title = title;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", blur);
    };
  }, [inTest, practising, switches, lang, maxWarnings]);

  useEffect(() => {
    if (!inTest) return;
    const exit = (e: BeforeUnloadEvent) => {
      if (!saved) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", exit);
    return () => window.removeEventListener("beforeunload", exit);
  }, [saved, inTest]);
  useEffect(() => () => void (clip && URL.revokeObjectURL(clip)), [clip]);

  /* --------------------------------------------------------------------- actions */
  async function start() {
    setBusy(true);
    setError("");
    try {
      if (demo) setData({ ...data, status: "In progress", started: new Date().toISOString() });
      else {
        await request("start", { language: lang, consent, ...(data?.emailCheck ? { code: startCode } : {}) });
        await load();
        advanceGuide("prepare");
      }
      setConfirmStart(false);
      window.scrollTo({ top: 0 });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function sendStartCode() {
    setBusy(true);
    setError("");
    try {
      await request("code", {});
      setCodeSent(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function save(
    action: "save" | "submit" = "save",
    next?: number,
    current = comm,
    out = timedOut,
    currentConversation = conversation,
  ) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      if (demo) {
        if (action === "submit") setData({ ...data, status: "Completed" });
      } else {
        const r = await request(action, {
          answers,
          written,
          conversation: currentConversation,
          timedOut: out,
          communication: data?.listening || data?.speaking ? current : null,
          revision,
        });
        setRevision(r.revision ?? revision);
        if (r.status === "Completed") setData((d: any) => ({ ...d, status: "Completed" }));
      }
      if (next !== undefined) {
        setIndex(next);
        window.scrollTo({ top: 0 });
      }
      setSaved(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  const saveRef = useRef(save);
  saveRef.current = save;

  async function recorded(r: { blob: Blob; transcript: string; metrics: Communication["metrics"] }) {
    if (!r.blob || r.blob.size === 0) {
      setError(c.emptyRecording);
      return;
    }
    let audio = comm.audio;
    if (!demo) {
      setBusy(true);
      setError("");
      try {
        audio = await saveAudio(token, r.blob);
      } catch (e: any) {
        setError(e.message);
        setBusy(false);
        return;
      } finally {
        setBusy(false);
      }
    }
    if (clip) URL.revokeObjectURL(clip);
    setClip(URL.createObjectURL(r.blob));
    setConversation(r.transcript);
    setSaved(false);
    const nextComm = { ...comm, mode: "voice" as const, metrics: r.metrics, audio };
    setComm(nextComm);
    if (!demo) save("save", undefined, nextComm, timedOut, r.transcript);
  }
  function switchMode(mode: "voice" | "typed") {
    setComm({ ...comm, mode, metrics: mode === "typed" ? undefined : comm.metrics });
    if (mode === "typed" && comm.mode === "voice") setConversation("");
    setSaved(false);
  }

  const q = inTest && index < total ? questions[index] : null;
  const answered = (item: any) =>
    item.format === "open" ? String(written[item.id] ?? "").trim().length >= 20 : answers[item.id] !== undefined;
  const answeredCount = questions.filter(answered).length;
  const skippedCount = questions.filter((item) => !answered(item) && timedOut.includes(item.id)).length;
  const listenDone = !listening || listening.questions.every((lq: any) => comm.listening.answers[lq.id] !== undefined);
  const replyDone =
    comm.mode === "voice" && voiceTask
      ? (comm.metrics?.durationSec ?? 0) >= 10 && (demo || !!comm.audio?.id)
      : conversation.trim().length >= 20;

  /* --------------------------------------------- per-question timer (real test) */
  useEffect(() => {
    if (!q) {
      setQLeft(null);
      return;
    }
    const limit = questionSeconds(q);
    const began = Date.now();
    setQLeft(limit);
    setCalcOpen(false);
    const id = setInterval(() => {
      const left = Math.max(0, limit - Math.floor((Date.now() - began) / 1000));
      setQLeft(left);
      if (left === 0) {
        clearInterval(id);
        toast(extra[lang].timeUp);
        const out = answered(q) ? timedOut : [...timedOut, q.id];
        setTimedOut(out);
        saveRef.current("save", index + 1, undefined, out);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [index, q?.id]);

  /* -------------------------------------------------------------------- keyboard */
  useEffect(() => {
    if (!q || q.format === "open") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /input|textarea|select/i.test(e.target.tagName)) return;
      const i = "abcd".indexOf(e.key.toLowerCase());
      if (i >= 0 && i < q.options[lang].length) {
        setAnswers((a) => ({ ...a, [q.id]: i }));
        setSaved(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q?.id, lang]);

  /* ----------------------------------------------------------------------- views */
  const languagePicker = CANDIDATE_LANGUAGES_ON ? <LanguagePicker lang={lang} setLang={setLang} label={t.language} /> : null;
  const headerRight = inTest ? (
    <>
      {switches > 0 && (
        <span className="cx-chip warn" role="status">
          <AlertTriangle size={14} /> {t.warnings(switches, maxWarnings)}
        </span>
      )}
      <span className={"cx-timer" + (seconds !== null && seconds <= 300 ? " low" : "")} data-tour="timer" aria-label={t.timeLeft}>
        <Clock3 size={15} /> {seconds === null ? "–:––" : clock(seconds)}
      </span>
      {languagePicker}
    </>
  ) : practising ? (
    <>
      <span className="cx-chip practice">{t.practiceBadge}</span>
      <span className="cx-timer paused" data-tour="timer">
        <Clock3 size={15} /> {clock((data?.minutes ?? 30) * 60)}
      </span>
      {languagePicker}
    </>
  ) : (
    languagePicker
  );


  let body: ReactNode;
  if (!data && !error) body = <div className="cx-card cx-center muted">{t.loading}</div>;
  else if (!data)
    body = (
      <div className="cx-card cx-center">
        <p className="error" role="alert">{error}</p>
        <Button variant="outline" onClick={load}>{t.retry}</Button>
      </div>
    );
  else if (lock)
    body = (
      <LockScreen t={t} lock={lock} onContinue={() => setLock(null)} demo={demo} />
    );
  else if (complete)
    body = (
      demo ? (
        <section className="cx-card cx-done">
          <span className="cx-done-icon"><CheckCircle2 size={30} /></span>
          <h1>{t.practiceDoneTitle}</h1>
          <p className="cx-lead">{t.practiceOnly}</p>
          <Button asChild variant="outline">
            <a href={pageUrl("/employee")}>{t.home}</a>
          </Button>
        </section>
      ) : (
        <div className="cx-stack">
          <div className="cx-banner" role="status">
            <CheckCircle2 size={18} />
            <div>
              <strong>{t.doneTitle}</strong>
              <span>{t.doneLead(data.name)}</span>
            </div>
          </div>
          {data.autoSubmitted === "time limit" && <p className="cx-note">{t.timeUpBody}</p>}
          <CandidateNextStep token={token} compact />
        </div>
      )
    );
  else if (data.status === "In progress")
    body = (
      <TestScreen
        {...{ t, c, x, lang, data, q, index, total, LISTEN, SPEAK, REVIEW, answers, setAnswers, written, setWritten, qLeft, calcOpen, setCalcOpen, busy, saved, setSaved, comm, setComm, conversation, setConversation, clip, voiceTask, listening, recorded, switchMode, answeredCount, skippedCount, listenDone, replyDone, seconds, timedOut, questions }}
        answered={answered}
        onNext={() => save("save", index + 1)}
        onSubmit={() => setConfirmSubmit(true)}
        goTo={(i: number) => setIndex(i)}
      />
    );
  else if (stage === "welcome")
    body = <Welcome t={t} data={data} total={total} lang={lang} setLang={setLang} onNext={() => { setStage("ready"); advanceGuide("accept"); }} />;
  else if (stage === "ready")
    body = (
      <Ready
        t={t}
        c={c}
        minutes={data.minutes}
        max={maxWarnings}
        consent={consent}
        setConsent={setConsent}
        onBack={() => setStage("welcome")}
        onPractice={() => setStage("practice")}
        onSkip={() => setStage("practiceDone")}
      />
    );
  else if (stage === "practice")
    body = <Practice t={t} c={c} x={x} lang={lang} onDone={(score) => { setPracticeScore(score); setStage("practiceDone"); }} />;
  else
    body = (
      <PracticeDone
        t={t}
        score={practiceScore}
        minutes={data.minutes}
        max={maxWarnings}
        busy={busy}
        onAgain={() => setStage("practice")}
        onStart={() => setConfirmStart(true)}
      />
    );

  const step = data?.status === "In progress" || complete ? 4 : stage === "welcome" ? 1 : stage === "ready" ? 2 : 3;
  return (
    <div className="cx-page" lang={lang}>
      <header className="cx-top">
        <div className="cx-top-in">
          <div className="cx-brand">
            <BrandMark />
          </div>
          <div className="cx-top-right">{headerRight}</div>
        </div>
        {inTest && total > 0 && (
          <div className="cx-progress" data-tour="progress" aria-hidden>
            <i style={{ width: `${(Math.min(index, total) / total) * 100}%` }} />
          </div>
        )}
      </header>
      <main className="cx-main">
        {!complete && !lock && data && !inTest && <Steps t={t} step={step} />}
        {error && data && <p className="error cx-error" role="alert">{error}</p>}
        {body}
        {guide && inTest && !demo && (
          <div className="cx-guide">
            <WalkthroughResults token={token} onComplete={() => setData({ ...data, status: "Completed" })} />
          </div>
        )}
      </main>
      <footer className="cx-foot">
        <ShieldCheck size={13} /> {BRAND.company} · FieldFit
      </footer>

      <Dialog open={!!warning} onOpenChange={(v) => !v && setWarning(null)}>
        <DialogContent className="cx-dialog" showCloseButton={false}>
          <span className={"cx-dialog-icon" + (warning?.practice ? "" : " warn")}><AlertTriangle size={22} /></span>
          <DialogHeader>
            <DialogTitle>{warning?.practice ? t.practiceLeftTitle : t.warnTitle}</DialogTitle>
            <DialogDescription>
              {warning?.practice ? t.practiceLeftBody(maxWarnings) : t.warnBody(warning?.n ?? 1, warning?.max ?? maxWarnings)}
            </DialogDescription>
          </DialogHeader>
          {!warning?.practice && (
            <div className="cx-pips" aria-hidden>
              {Array.from({ length: warning?.max ?? maxWarnings }, (_, i) => (
                <i key={i} className={i < (warning?.n ?? 0) ? "on" : ""} />
              ))}
              <Lock size={14} />
            </div>
          )}
          {!warning?.practice && (warning?.n ?? 0) >= (warning?.max ?? maxWarnings) && <p className="cx-warn-last">{t.warnLast}</p>}
          <Button className="wide" onClick={() => setWarning(null)}>{t.backToTest}</Button>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmStart} onOpenChange={setConfirmStart}>
        <DialogContent className="cx-dialog">
          <span className="cx-dialog-icon"><TimerReset size={22} /></span>
          <DialogHeader>
            <DialogTitle>{t.confirmTitle}</DialogTitle>
            <DialogDescription>{t.confirmBody(data?.minutes ?? 30)}</DialogDescription>
          </DialogHeader>
          {!consent && <p className="cx-warn-last">{c.consent}</p>}
          {!demo && data?.emailCheck && (
            <div className="cx-code">
              <p>{codeSent ? ui.en.codeSent(data.emailHint) : ui.en.emailCheckIntro(data.emailHint)}</p>
              {codeSent && (
                <label>
                  <span>{ui.en.codeLabel}</span>
                  <input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={7}
                    autoFocus
                    value={startCode}
                    onChange={(e) => setStartCode(e.target.value)}
                    placeholder="123456"
                  />
                </label>
              )}
              {error && <p className="cx-warn-last" role="alert">{error}</p>}
              <button type="button" className="text-link" disabled={busy} onClick={sendStartCode}>
                {codeSent ? ui.en.resendCode : ui.en.sendCode}
              </button>
            </div>
          )}
          <div className="cx-dialog-actions">
            <Button variant="outline" onClick={() => setConfirmStart(false)}>{t.notYet}</Button>
            <Button
              disabled={busy || !consent || (!demo && data?.emailCheck && startCode.replace(/\s/g, "").length !== 6)}
              onClick={start}
            >
              {t.startReal} <ArrowRight size={15} />
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmSubmit} onOpenChange={setConfirmSubmit}>
        <DialogContent className="cx-dialog">
          <span className="cx-dialog-icon"><BadgeCheck size={22} /></span>
          <DialogHeader>
            <DialogTitle>{t.submitTitle}</DialogTitle>
            <DialogDescription>{t.submitBody}</DialogDescription>
          </DialogHeader>
          <div className="cx-dialog-actions">
            <Button variant="outline" onClick={() => setConfirmSubmit(false)}>{t.goBack}</Button>
            <Button disabled={busy} onClick={async () => { setConfirmSubmit(false); await save("submit"); }}>
              {t.submit}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ============================================================= shared pieces */

function LanguagePicker({ lang, setLang, label }: { lang: Lang; setLang: (l: Lang) => void; label: string }) {
  return (
    <label className="cx-lang">
      <Globe2 size={14} />
      <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label={label}>
        {Object.entries(LANGS).map(([k, v]) => (
          <option key={k} value={k}>{v}</option>
        ))}
      </select>
      <ChevronDown size={13} />
    </label>
  );
}

function Steps({ t, step }: { t: any; step: number }) {
  return (
    <ol className="cx-steps" aria-label={t.stepOf(step, 4)}>
      {t.steps.map((s: string, i: number) => (
        <li key={s} className={i + 1 < step ? "done" : i + 1 === step ? "on" : ""} aria-current={i + 1 === step ? "step" : undefined}>
          <span>{i + 1 < step ? <CheckCircle2 size={14} /> : i + 1}</span>
          {s}
        </li>
      ))}
    </ol>
  );
}

/** The situation shown as the document it refers to (stock count report, route plan…), with figures highlighted. */
function Exhibit({ scenario, source, lang }: { scenario: string; source?: string | null; lang: Lang }) {
  if (!scenario) return null;
  const kind = docKind(source);
  return (
    <figure className={"cx-exhibit" + (kind ? " doc" : "")} data-tour="reference">
      {kind && (
        <figcaption>
          <FileText size={14} /> {DOCS[kind][lang]}
        </figcaption>
      )}
      <div className="cx-exhibit-body">
        {scenario.split(/\n+/).map((para, i) => (
          <p key={i}>
            {figureParts(para).map((part, j) => (part.figure ? <b key={j}>{part.text}</b> : <span key={j}>{part.text}</span>))}
          </p>
        ))}
      </div>
    </figure>
  );
}

function QTimer({ left, limit }: { left: number; limit: number }) {
  const r = 15;
  const len = 2 * Math.PI * r;
  const low = left <= 15;
  return (
    <span className={"cx-qtimer" + (low ? " low" : "")} data-tour="qtimer" role="timer" aria-live={low ? "polite" : "off"}>
      <svg viewBox="0 0 36 36" aria-hidden>
        <circle cx="18" cy="18" r={r} className="track" />
        <circle cx="18" cy="18" r={r} className="bar" strokeDasharray={len} strokeDashoffset={len * (1 - left / limit)} />
      </svg>
      <strong>{clock(left)}</strong>
    </span>
  );
}

function Options({
  options,
  value,
  onChange,
  reveal,
}: {
  options: string[];
  value: number | undefined;
  onChange: (i: number) => void;
  reveal?: { best: number; points: number[] };
}) {
  return (
    <div className="cx-options" role="radiogroup" data-tour="answers">
      {options.map((o, i) => {
        const state = reveal ? (i === reveal.best ? " right" : i === value ? " wrong" : " dim") : "";
        return (
          <button
            type="button"
            key={i}
            role="radio"
            aria-checked={value === i}
            disabled={!!reveal}
            className={"cx-option" + (value === i ? " on" : "") + state}
            onClick={() => onChange(i)}
          >
            <span className="cx-letter">{"ABCD"[i]}</span>
            <span className="cx-option-text">{o}</span>
            {reveal && i === reveal.best && <CheckCircle2 size={18} className="cx-mark" />}
            {reveal && i === value && i !== reveal.best && <XCircle size={18} className="cx-mark" />}
          </button>
        );
      })}
    </div>
  );
}

/* ================================================================== welcome */

function Welcome({ t, data, total, lang, setLang, onNext }: any) {
  const role = (data.roleTitle ?? "").split(" (")[0] || "Field sales";
  return (
    <section className="cx-card cx-hero">
      <span className="cx-eyebrow">{BRAND.company}</span>
      <h1>{t.hello(data.name ?? "")}</h1>
      <p className="cx-lead">{t.helloLead}</p>
      <div className="cx-facts">
        <div>
          <span>{t.role}</span>
          <strong>{role}</strong>
        </div>
        <div>
          <span>{t.time}</span>
          <strong>{t.timeValue(data.minutes)}</strong>
        </div>
        <div>
          <span>{t.items}</span>
          <strong>{t.itemsValue(total)}</strong>
        </div>
      </div>
      <div className={"cx-split" + (CANDIDATE_LANGUAGES_ON ? "" : " single")}>
        <div>
          <h2>{t.howTitle}</h2>
          <ol className="cx-how">
            {t.how.map((h: any, i: number) => (
              <li key={i}>
                <span>{i + 1}</span>
                <div>
                  <strong>{h.title}</strong>
                  <small>{h.body}</small>
                </div>
              </li>
            ))}
          </ol>
        </div>
        {CANDIDATE_LANGUAGES_ON && <div className="cx-lang-box">
          <h2>{t.language}</h2>
          <div className="cx-lang-choices" role="radiogroup">
            {Object.entries(LANGS).map(([k, v]) => (
              <button key={k} type="button" role="radio" aria-checked={lang === k} className={lang === k ? "on" : ""} onClick={() => setLang(k as Lang)}>
                {v}
                {lang === k && <CheckCircle2 size={15} />}
              </button>
            ))}
          </div>
          <small className="muted">{t.languageHint}</small>
        </div>}
      </div>
      <div className="cx-actions">
        <Button size="lg" onClick={onNext} data-guide="accept">
          {t.getStarted} <ArrowRight size={16} />
        </Button>
      </div>
    </section>
  );
}

/* ==================================================================== ready */

const RULE_ICONS = [MonitorSmartphone, TimerReset, Clock3, Save, Mic];

function Ready({ t, c, minutes, max, consent, setConsent, onBack, onPractice, onSkip }: any) {
  return (
    <section className="cx-card" data-guide="prepare">
      <h1>{t.readyTitle}</h1>
      <p className="cx-lead">{t.readyLead}</p>
      <ul className="cx-rules">
        {t.rules(minutes, max).map((r: any, i: number) => {
          const Icon = RULE_ICONS[i] ?? ShieldCheck;
          return (
            <li key={i} className={i === 0 ? "key" : ""}>
              <span className="cx-rule-icon"><Icon size={18} /></span>
              <div>
                <strong>{r.title}</strong>
                <p>{r.body}</p>
                {i === 0 && (
                  <div className="cx-pips small" aria-hidden>
                    {Array.from({ length: max }, (_, k) => <i key={k} className="on" />)}
                    <Lock size={12} />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <details className="cx-privacy">
        <summary>
          <ShieldCheck size={15} /> {t.privacyTitle}
        </summary>
        <p>{c.privacy}</p>
      </details>
      <label className="cx-consent">
        <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} />
        <span>{c.consent}</span>
      </label>
      <div className="cx-actions">
        <Button variant="ghost" onClick={onBack}>{t.back}</Button>
        <span className="cx-grow" />
        <button type="button" className="text-link" disabled={!consent} onClick={onSkip}>{t.skipPractice}</button>
        <Button size="lg" disabled={!consent} onClick={onPractice}>
          <PlayCircle size={16} /> {t.startPractice}
        </Button>
      </div>
    </section>
  );
}

/* ================================================================= practice */

function Practice({ t, c, x, lang, onDone }: { t: any; c: any; x: any; lang: Lang; onDone: (score: number) => void }) {
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [tour, setTour] = useState<number | null>(0);
  const [left, setLeft] = useState(0);
  const [calcOpen, setCalcOpen] = useState(false);
  const q = PRACTICE_ROUND[i];
  const limit = questionSeconds(q);
  const { scenario, ask } = splitPrompt(q.prompt[lang]);
  const best = q.points.indexOf(Math.max(...q.points));
  const isChecked = !!checked[q.id];

  // The practice timer runs only after the tour, and simply reveals the answer at zero.
  useEffect(() => {
    if (tour !== null || isChecked) return;
    const began = Date.now();
    setLeft(limit);
    const id = setInterval(() => {
      const l = Math.max(0, limit - Math.floor((Date.now() - began) / 1000));
      setLeft(l);
      if (l === 0) {
        clearInterval(id);
        setChecked((c) => ({ ...c, [q.id]: true }));
      }
    }, 1000);
    return () => clearInterval(id);
  }, [i, tour, isChecked]);
  useEffect(() => {
    if (tour !== null) setLeft(limit);
  }, [tour, i]);

  const score = PRACTICE_ROUND.filter((p) => picked[p.id] === p.points.indexOf(Math.max(...p.points))).length;
  const right = picked[q.id] === best;
  const last = i === PRACTICE_ROUND.length - 1;

  return (
    <>
      <div className="cx-progress inline" data-tour="progress" aria-hidden>
        <i style={{ width: `${(i / PRACTICE_ROUND.length) * 100}%` }} />
      </div>
      <section className="cx-card cx-question">
        <div className="cx-qhead">
          <span className="cx-eyebrow">{t.qOf(i + 1, PRACTICE_ROUND.length)}</span>
          <div className="cx-qtools">
            {q.cap === 0 && (
              <button type="button" className={"cx-tool" + (calcOpen ? " on" : "")} onClick={() => setCalcOpen(!calcOpen)}>
                <CalcIcon size={15} /> {t.calculator}
              </button>
            )}
            <QTimer left={left} limit={limit} />
          </div>
        </div>
        {calcOpen && <div className="cx-calc"><Calculator /></div>}
        {q.visual ? (
          <div className="cx-visual" data-tour="reference">
            {scenario && <p className="cx-situation">{scenario}</p>}
            <QuestionVisual visual={q.visual} lang={lang} />
          </div>
        ) : (
          <Exhibit scenario={scenario} lang={lang} />
        )}
        <h2 className="cx-ask">{ask}</h2>
        <Options
          options={q.options[lang]}
          value={picked[q.id]}
          onChange={(v) => setPicked({ ...picked, [q.id]: v })}
          reveal={isChecked ? { best, points: q.points } : undefined}
        />
        {isChecked && (
          <div className={"cx-feedback" + (right ? " good" : "")} role="status">
            <strong>
              {picked[q.id] === undefined ? t.outOfTime : right ? (q.format === "weighted" ? t.best : t.correct) : t.notQuite}
            </strong>
            <p>{q.why[lang]}</p>
          </div>
        )}
        <div className="cx-qfoot">
          <span className="muted small cx-keys"><Keyboard size={13} /> A · B · C · D</span>
          {!isChecked ? (
            <Button data-tour="next" disabled={picked[q.id] === undefined} onClick={() => setChecked({ ...checked, [q.id]: true })}>
              {t.check}
            </Button>
          ) : (
            <Button data-tour="next" onClick={() => (last ? onDone(score) : (setI(i + 1), setCalcOpen(false), window.scrollTo({ top: 0 })))}>
              {last ? t.finishPractice : t.nextPractice} <ArrowRight size={15} />
            </Button>
          )}
        </div>
      </section>
      {tour !== null && <Tour t={t} step={tour} setStep={setTour} />}
    </>
  );
}

const TOUR_TARGETS = ["timer", "qtimer", "progress", "reference", "answers", "next"];

/** Spotlight tour over the real question screen, shown once at the start of practice. */
function Tour({ t, step, setStep }: { t: any; step: number; setStep: (s: number | null) => void }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const target = TOUR_TARGETS[step];
  useEffect(() => {
    const el = document.querySelector(`[data-tour="${target}"]`) as HTMLElement | null;
    if (!el) return setRect(null);
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    const place = () => setRect(el.getBoundingClientRect());
    const id = setTimeout(place, 320);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      clearTimeout(id);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [target]);
  const n = TOUR_TARGETS.length;
  const item = t.tour[step];
  const pad = 6;
  const below = rect ? rect.bottom + 180 < window.innerHeight : true;
  const cardTop = rect ? (below ? rect.bottom + 12 : Math.max(12, rect.top - 12)) : window.innerHeight / 2;
  const cardLeft = rect ? Math.min(Math.max(12, rect.left), window.innerWidth - 332) : 12;
  return (
    <div className="cx-tour" role="dialog" aria-modal="true" aria-label={item.title}>
      {rect ? (
        <div
          className="cx-spot"
          style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }}
        />
      ) : (
        <div className="cx-spot none" />
      )}
      <div className="cx-tour-card" style={{ top: cardTop, left: cardLeft, transform: below ? undefined : "translateY(-100%)" }}>
        <span className="cx-eyebrow">{t.tourCount(step + 1, n)}</span>
        <strong>{item.title}</strong>
        <p>{item.body}</p>
        <div className="cx-tour-actions">
          <button type="button" className="text-link" onClick={() => setStep(null)}>{t.tourSkip}</button>
          <Button size="sm" onClick={() => setStep(step + 1 < n ? step + 1 : null)}>
            {step + 1 < n ? t.tourNext : t.tourDone}
          </Button>
        </div>
      </div>
    </div>
  );
}

function PracticeDone({ t, score, minutes, max, busy, onAgain, onStart }: any) {
  return (
    <section className="cx-card cx-hero">
      <span className="cx-done-icon"><BadgeCheck size={30} /></span>
      <h1>{t.practiceDoneTitle}</h1>
      {score !== null && <p className="cx-lead">{t.practiceDoneLead(score, PRACTICE_ROUND.length)}</p>}
      <ul className="cx-remind">
        {t.remind(minutes, max).map((r: string, i: number) => (
          <li key={i}>
            <CheckCircle2 size={16} /> {r}
          </li>
        ))}
      </ul>
      <div className="cx-actions">
        <Button variant="ghost" onClick={onAgain}>{t.practiceAgain}</Button>
        <span className="cx-grow" />
        <Button size="lg" disabled={busy} onClick={onStart}>
          {t.startReal} <ArrowRight size={16} />
        </Button>
      </div>
    </section>
  );
}

/* ===================================================================== test */

function TestScreen(p: any) {
  const { t, c, x, lang, data, q, index, total, LISTEN, SPEAK, answers, setAnswers, written, setWritten, qLeft, calcOpen, setCalcOpen, busy, saved, setSaved, comm, setComm, conversation, setConversation, clip, voiceTask, listening, recorded, switchMode, answeredCount, skippedCount, listenDone, replyDone, seconds, timedOut, questions, answered } = p;
  const status = (
    <span className="muted small cx-save">
      {(busy || saved) && <Save size={13} />} {busy ? t.saving : saved ? t.saved : ""}
    </span>
  );
  if (q) {
    const { scenario, ask } = splitPrompt(q.prompt[lang]);
    const limit = questionSeconds(q);
    return (
      <section className="cx-card cx-question" key={q.id}>
        <div className="cx-qhead">
          <span className="cx-eyebrow" data-tour="progress">{t.qOf(index + 1, total)}</span>
          <div className="cx-qtools">
            {(q.cap === 0 || q.cap === 5) && q.format !== "open" && (
              <button type="button" className={"cx-tool" + (calcOpen ? " on" : "")} onClick={() => setCalcOpen(!calcOpen)}>
                <CalcIcon size={15} /> {t.calculator}
              </button>
            )}
            {qLeft !== null && <QTimer left={qLeft} limit={limit} />}
          </div>
        </div>
        {calcOpen && <div className="cx-calc"><Calculator /></div>}
        {q.translated === false && lang !== "en" && <p className="cx-note small">{x.untranslated}</p>}
        {q.visual ? (
          <div className="cx-visual">
            {scenario && <p className="cx-situation">{scenario}</p>}
            <QuestionVisual visual={q.visual} lang={lang} />
          </div>
        ) : (
          <Exhibit scenario={scenario} source={q.source} lang={lang} />
        )}
        <h2 className="cx-ask">{ask}</h2>
        {q.format === "open" ? (
          <div className="cx-write">
            <label className="form-label" htmlFor={"w-" + q.id}>{t.writeLabel}</label>
            <textarea
              id={"w-" + q.id}
              value={written[q.id] ?? ""}
              maxLength={6000}
              placeholder={t.writeHint}
              onChange={(e) => {
                setWritten({ ...written, [q.id]: e.target.value });
                setSaved(false);
              }}
            />
            <small className="muted">{(written[q.id] ?? "").length}/6000 · {c.write}</small>
          </div>
        ) : (
          <Options
            options={q.options[lang]}
            value={answers[q.id]}
            onChange={(v) => {
              setAnswers({ ...answers, [q.id]: v });
              setSaved(false);
            }}
          />
        )}
        <div className="cx-qfoot">
          {status}
          <Button size="lg" disabled={busy || !answered(q)} onClick={p.onNext}>
            {t.next} <ArrowRight size={15} />
          </Button>
        </div>
      </section>
    );
  }
  if (index === LISTEN)
    return (
      <section className="cx-card cx-question">
        <div className="cx-qhead">
          <span className="cx-eyebrow">{t.sectionSpoken} · {c.listenReview}</span>
        </div>
        <h2 className="cx-ask">{c.listenTitle}</h2>
        <p className="muted">{c.listenIntro}</p>
        <ListeningClip
          lang={lang}
          script={listening.script}
          audio={listening.audio}
          maxPlays={listening.maxPlays}
          plays={comm.listening.plays}
          onPlay={() => setComm({ ...comm, listening: { ...comm.listening, plays: comm.listening.plays + 1 } })}
          t={c}
        />
        {listening.questions.map((lq: any, n: number) => (
          <div className="cx-listen-q" key={lq.id}>
            <p>
              <strong>{n + 1}.</strong> {lq.prompt[lang]}
            </p>
            <Options
              options={lq.options[lang]}
              value={comm.listening.answers[lq.id]}
              onChange={(v) => {
                setComm({ ...comm, listening: { ...comm.listening, answers: { ...comm.listening.answers, [lq.id]: v } } });
                setSaved(false);
              }}
            />
          </div>
        ))}
        <div className="cx-qfoot">
          {status}
          <Button size="lg" disabled={busy || !listenDone} onClick={p.onNext}>
            {t.next} <ArrowRight size={15} />
          </Button>
        </div>
      </section>
    );
  if (index === SPEAK)
    return (
      <section className="cx-card cx-question">
        <div className="cx-qhead">
          <span className="cx-eyebrow">{t.sectionSpoken} · {c.conversation}</span>
        </div>
        <h2 className="cx-ask">{(data.speaking?.customer ?? null)?.[lang] ?? ROLEPLAY[lang as Lang]}</h2>
        {voiceTask && comm.mode === "voice" ? (
          <>
            <p className="muted">{c.speakIntro}</p>
            <VoiceRecorder lang={lang} attempts={comm.metrics?.attempts ?? 0} maxAttempts={MAX_ATTEMPTS} onDone={recorded} t={c} />
            {(clip || comm.metrics) && (
              <div className="voice-result">
                {clip && (
                  <>
                    <span className="form-label">{c.yourRecording}</span>
                    <audio
                      controls
                      preload="metadata"
                      src={clip}
                      onLoadedMetadata={(e) => {
                        const el = e.currentTarget;
                        if (el.duration === Infinity && !el.dataset.probed) {
                          el.dataset.probed = "1";
                          const onTime = () => {
                            el.removeEventListener("timeupdate", onTime);
                            el.currentTime = 0;
                          };
                          el.addEventListener("timeupdate", onTime);
                          el.currentTime = 1e101;
                        }
                      }}
                    />
                  </>
                )}
                <span className="form-label">{c.transcript}</span>
                <blockquote>{conversation || c.noTranscript}</blockquote>
              </div>
            )}
            {!replyDone && comm.metrics && <p className="muted">{c.recordFirst}</p>}
            <button type="button" className="text-link cx-switch" onClick={() => switchMode("typed")}>
              <Keyboard size={14} /> {c.typeInstead}
            </button>
            <p className="muted small">{c.typedNote}</p>
          </>
        ) : (
          <div className="cx-write">
            <p className="muted">{voiceTask ? c.typedIntro : c.pending}</p>
            <label className="form-label" htmlFor="conversation">{c.reply}</label>
            <textarea
              id="conversation"
              value={conversation}
              maxLength={6000}
              placeholder={c.placeholder}
              onChange={(e) => {
                setConversation(e.target.value);
                setSaved(false);
              }}
            />
            <small className="muted">{conversation.length}/6000 · {c.write}</small>
            {voiceTask && (
              <button type="button" className="text-link cx-switch" onClick={() => switchMode("voice")}>
                <Mic size={14} /> {c.useVoice}
              </button>
            )}
          </div>
        )}
        <div className="cx-qfoot">
          {status}
          <Button size="lg" disabled={busy || !replyDone} onClick={p.onNext}>
            {t.toReview} <ArrowRight size={15} />
          </Button>
        </div>
      </section>
    );
  // Review and submit
  const ready = listenDone && replyDone && questions.every((item: any) => answered(item) || timedOut.includes(item.id));
  return (
    <section className="cx-card">
      <h1>{t.reviewTitle}</h1>
      <p className="cx-lead">{t.reviewLead}</p>
      <div className="cx-facts">
        <div>
          <span>{t.answered}</span>
          <strong>
            {answeredCount}/{total}
          </strong>
        </div>
        <div className={skippedCount ? "warn" : ""}>
          <span>{t.skipped}</span>
          <strong>{skippedCount}</strong>
        </div>
        <div>
          <span>{t.timeLeft}</span>
          <strong>{seconds === null ? "–" : clock(seconds)}</strong>
        </div>
      </div>
      <div className="cx-review-grid" aria-label={t.answered}>
        {questions.map((item: any, i: number) => (
          <span key={item.id} className={answered(item) ? "ok" : "skip"} title={answered(item) ? t.answered : t.skipped}>
            {i + 1}
          </span>
        ))}
      </div>
      {skippedCount > 0 && <p className="cx-note small">{t.skippedNote}</p>}
      <ul className="cx-checklist">
        {listening && (
          <li className={listenDone ? "ok" : ""}>
            {listenDone ? <CheckCircle2 size={16} /> : <XCircle size={16} />} {t.listening}
            <button type="button" className="text-link" onClick={() => p.goTo(LISTEN)}>{listenDone ? t.doneMark : t.todo}</button>
          </li>
        )}
        <li className={replyDone ? "ok" : ""}>
          {replyDone ? <CheckCircle2 size={16} /> : <XCircle size={16} />} {t.reply}
          <button type="button" className="text-link" onClick={() => p.goTo(SPEAK)}>{replyDone ? t.doneMark : t.todo}</button>
        </li>
      </ul>
      <div className="cx-actions">
        <span className="cx-grow" />
        <Button size="lg" disabled={busy || !ready} onClick={p.onSubmit}>
          <BadgeCheck size={16} /> {t.submit}
        </Button>
      </div>
    </section>
  );
}

/* ===================================================================== lock */

function LockScreen({ t, lock, onContinue, demo }: { t: any; lock: Lock; onContinue: () => void; demo: boolean }) {
  return (
    <section className="cx-card cx-locked" role="alert">
      <span className="cx-lock-icon">{lock.kind === "time" ? <Clock3 size={30} /> : <Lock size={30} />}</span>
      <h1>{lock.kind === "time" ? t.timeUpTitle : t.lockedTitle}</h1>
      <p className="cx-lead">{lock.kind === "time" ? t.timeUpBody : t.lockedBody(lock.n)}</p>
      {lock.kind === "switches" && (
        <div className="cx-pips" aria-hidden>
          {Array.from({ length: Math.max(lock.n - 1, 1) }, (_, i) => <i key={i} className="on" />)}
          <Lock size={14} />
        </div>
      )}
      {!demo && (
        <Button size="lg" onClick={onContinue}>
          {t.continue} <ArrowRight size={16} />
        </Button>
      )}
    </section>
  );
}
