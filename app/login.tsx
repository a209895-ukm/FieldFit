import { useEffect, useState } from "react";
import { ArrowLeft, KeyRound, LogIn, Mail, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pageUrl, STATIC_DEMO } from "@/lib/navigation";
import { BRAND, STAFF_ROLES } from "@/lib/client-config";
import { DEFAULT_USERS, setSessionEmail, type StaffUser } from "@/lib/session";

const DEMO_KEY = "fieldfit-pages-demo-v1";
/** Accounts saved in this browser (added by the Master Admin) plus the three demo accounts. */
function knownUsers(): StaffUser[] {
  let saved: StaffUser[] = [];
  try {
    const raw = window.localStorage.getItem(DEMO_KEY);
    const users = raw ? JSON.parse(raw).users : null;
    if (Array.isArray(users)) saved = users;
  } catch {
    /* storage unavailable */
  }
  return [
    ...saved,
    ...DEFAULT_USERS.filter((d) => !saved.some((u) => u.email === d.email)),
  ];
}

export function BrandMark() {
  return (
    <a className="brand" href={pageUrl("/")}>
      <span className="brand-mark">ff</span>FieldFit
      <span className="brand-dot">.</span>
      <span className="brand-client">for {BRAND.company}</span>
    </a>
  );
}

export function StaffLogin() {
  return STATIC_DEMO ? <DemoLogin /> : <ServerLogin />;
}

const post = (path: string, data: unknown) =>
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

/** Server version: email code (6 digits) or Microsoft sign-in. Only invited staff accounts. */
function ServerLogin() {
  const [config, setConfig] = useState<{
    email: boolean;
    microsoft: boolean;
  } | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const enter = (user: StaffUser) => {
    setSessionEmail(user.email);
    window.location.assign(pageUrl("/employer"));
  };
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("signed-in")) {
      // Back from Microsoft: the server has set the sign-in cookie.
      fetch("/api/session")
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => enter(d.user))
        .catch(() => setError("Sign-in didn’t complete. Please try again."));
    } else {
      // Opening the sign-in page (including "Sign out") ends any earlier sign-in.
      setSessionEmail(null);
      fetch("/api/session/logout", { method: "POST" }).catch(() => {});
      const e = params.get("error");
      if (e)
        setError(
          e === "no-account"
            ? "That Microsoft account has no FieldFit access. Ask your Master Admin to add you."
            : e,
        );
    }
    fetch("/api/auth/config")
      .then((r) => r.json())
      .then(setConfig)
      .catch(() => setConfig({ email: false, microsoft: false }));
  }, []);
  async function sendCode() {
    setBusy(true);
    setError("");
    const r = await post("/api/session/code", { email }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r?.ok)
      return setError(
        d.error ?? "Couldn’t send the code. Check your connection.",
      );
    setNotice(d.message);
    setStep("code");
  }
  async function verify() {
    setBusy(true);
    setError("");
    const r = await post("/api/session/verify", { email, code }).catch(
      () => null,
    );
    const d = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r?.ok) return setError(d.error ?? "Sign-in failed. Please try again.");
    enter(d.user);
  }
  return (
    <div className="login-page">
      <header className="login-header">
        <BrandMark />
        <a className="portal-switch" href={pageUrl("/")}>
          <ArrowLeft size={15} /> Back
        </a>
      </header>
      <main className="login-layout">
        <section className="login-card">
          <div className="eyebrow">STAFF SIGN-IN</div>
          <h1>Sign in to your hiring workspace</h1>
          <p className="login-lead">
            {step === "email"
              ? "Use your company email. We’ll email you a 6-digit code."
              : notice}
          </p>
          {step === "email" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendCode();
              }}
            >
              <label htmlFor="staff-email">Company email</label>
              <input
                id="staff-email"
                type="email"
                required
                autoFocus
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError("");
                }}
                placeholder="name@company.com"
              />
              {error && (
                <p className="login-error" role="alert">
                  {error}
                </p>
              )}
              <Button
                type="submit"
                className="login-submit"
                disabled={busy || config?.email === false}
              >
                <Mail size={16} /> {busy ? "Sending…" : "Email me a code"}
              </Button>
              {config?.email === false && (
                <p className="login-error">
                  Email sign-in isn’t set up on this server yet.
                </p>
              )}
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                verify();
              }}
            >
              <label htmlFor="staff-code">6-digit code sent to {email}</label>
              <input
                id="staff-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]{6,7}"
                maxLength={7}
                required
                autoFocus
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setError("");
                }}
                placeholder="123456"
              />
              {error && (
                <p className="login-error" role="alert">
                  {error}
                </p>
              )}
              <Button type="submit" className="login-submit" disabled={busy}>
                <LogIn size={16} /> {busy ? "Checking…" : "Sign in"}
              </Button>
              <p className="login-footnote">
                <button
                  type="button"
                  className="link-button"
                  onClick={sendCode}
                  disabled={busy}
                >
                  Send a new code
                </button>
                {" · "}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setStep("email");
                    setCode("");
                    setError("");
                  }}
                >
                  Use a different email
                </button>
              </p>
            </form>
          )}
          {config?.microsoft && step === "email" && (
            <>
              <div className="login-divider">or</div>
              <Button
                variant="outline"
                className="login-submit"
                onClick={() =>
                  window.location.assign("/api/auth/microsoft/start")
                }
              >
                <KeyRound size={16} /> Sign in with Microsoft
              </Button>
            </>
          )}
          <p className="login-footnote">
            <ShieldCheck size={14} />
            Candidates don’t sign in. They use the personal link sent by HR.
          </p>
        </section>
      </main>
    </div>
  );
}

/** GitHub Pages demo: pick a demo account, no password. */
function DemoLogin() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  function signIn(address: string) {
    const user = knownUsers().find(
      (u) => u.email.toLowerCase() === address.trim().toLowerCase(),
    );
    if (!user) {
      setError("No account for this email. Ask your Master Admin to add you.");
      return;
    }
    setSessionEmail(user.email);
    window.location.assign(pageUrl("/employer"));
  }
  return (
    <div className="login-page">
      <header className="login-header">
        <BrandMark />
        <a className="portal-switch" href={pageUrl("/")}>
          <ArrowLeft size={15} /> Back
        </a>
      </header>
      <main className="login-layout">
        <section className="login-card">
          <div className="eyebrow">STAFF SIGN-IN</div>
          <h1>Sign in to your hiring workspace</h1>
          <p className="login-lead">
            Use your company email. Your role decides what you can see.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              signIn(email);
            }}
          >
            <label htmlFor="staff-email">Company email</label>
            <input
              id="staff-email"
              type="email"
              required
              autoFocus
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError("");
              }}
              placeholder="name@company.com"
            />
            {error && (
              <p className="login-error" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" className="login-submit">
              <LogIn size={16} /> Sign in
            </Button>
          </form>
          <p className="login-footnote">
            <ShieldCheck size={14} />
            Candidates don’t sign in. They use the personal link sent by HR.
          </p>
        </section>

        <aside className="login-note" aria-label="Demo accounts">
          <div className="login-note-head">
            <strong>Demo accounts</strong>
            <span>No password needed</span>
          </div>
          <ul>
            {DEFAULT_USERS.map((u) => (
              <li key={u.email}>
                <button
                  type="button"
                  onClick={() => {
                    setEmail(u.email);
                    setError("");
                  }}
                  title="Fill in this email"
                >
                  <span className={"role-pill role-" + u.role}>
                    {STAFF_ROLES[u.role].label}
                  </span>
                  <code>{u.email}</code>
                  <small>{STAFF_ROLES[u.role].note}</small>
                </button>
              </li>
            ))}
          </ul>
          <p>
            Click an account to fill it in, then sign in.
            {STATIC_DEMO &&
              " Microsoft 365 sign-in replaces this once the client’s IT team confirms hosting."}
          </p>
        </aside>
      </main>
    </div>
  );
}
