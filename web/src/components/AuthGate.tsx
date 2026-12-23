import { FormEvent, useMemo, useState } from "react";
import { loginAccount, registerAccount } from "../api/client";
import { Logo } from "../logo";
import type { AuthStatus, AuthUser } from "../types/timeviewer";
import { formatDateLongCn, getDateSubtitle, shanghaiNowParts } from "../utils/dateUtils";

interface AuthGateProps {
  status: AuthStatus;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthGate({ status, onAuthenticated }: AuthGateProps) {
  const firstRun = !status.initialized;
  const [mode, setMode] = useState<"login" | "register">(firstRun ? "register" : "login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const { todayLabel, subtitle } = useMemo(() => {
    const { date } = shanghaiNowParts();
    return {
      todayLabel: formatDateLongCn(date),
      subtitle: getDateSubtitle(date, true),
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const trimmedUser = username.trim();
    if (!trimmedUser) {
      setError("请输入用户名");
      return;
    }
    if (password.length < 8) {
      setError("密码至少需要 8 位字符");
      return;
    }
    if (mode === "register" && password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    try {
      const user =
        mode === "register"
          ? await registerAccount({
              username: trimmedUser,
              displayName: displayName.trim() || undefined,
              password,
              inviteCode: inviteCode.trim() || undefined,
            })
          : await loginAccount({ username: trimmedUser, password });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const needsInvite = !firstRun && !status.allowOpenRegister;

  return (
    <div className="win-app tv-auth-app">
      <header className="dw-titlebar tv-auth-titlebar" aria-label="Time Viewer 标题栏">
        <div className="dw-brand">
          <div className="dw-brand-logo">
            <Logo />
          </div>
          <span className="dw-brand-name">Time Viewer</span>
        </div>
      </header>

      <main className="tv-auth-stage win-scroll">
        <section className="tv-auth-window tv-auth-card" aria-labelledby="tv-auth-title">
          {/* Left Showcase Panel — Mirrors the Real Time Viewer Workbench & OKLCH Timeline */}
          <aside className="tv-auth-showcase" aria-hidden="true">
            <div className="tv-auth-masthead">
              <div className="tv-auth-masthead-top">
                <span className="dw-insp-badge">时间编织工作台</span>
                <span className="tv-auth-masthead-chip font-mono tabular-nums">v1.0</span>
              </div>
              <div className="tv-auth-masthead-date tabular-nums">{todayLabel}</div>
              <div className="tv-auth-masthead-sub">{subtitle}</div>
            </div>

            <div className="tv-auth-preview">
              <div className="tv-auth-preview-list">
                <div className="tv-auth-preview-row">
                  <span className="tv-auth-preview-hour font-mono tabular-nums">09:30</span>
                  <div className="tv-auth-preview-block ev-blue">
                    <span className="tv-auth-preview-bar" />
                    <div className="tv-auth-preview-body">
                      <div className="tv-auth-preview-head">
                        <span className="tv-auth-preview-title">核心方案梳理与排期</span>
                        <span className="dw-badge-p1">P1</span>
                      </div>
                      <span className="tv-auth-preview-meta font-mono tabular-nums">09:30 – 11:00 · 90m</span>
                    </div>
                  </div>
                </div>

                <div className="tv-auth-now-divider">
                  <span className="tv-auth-now-dot" />
                  <span className="tv-auth-now-line" />
                </div>

                <div className="tv-auth-preview-row">
                  <span className="tv-auth-preview-hour font-mono tabular-nums">14:00</span>
                  <div className="tv-auth-preview-block ev-emerald">
                    <span className="tv-auth-preview-bar" />
                    <div className="tv-auth-preview-body">
                      <div className="tv-auth-preview-head">
                        <span className="tv-auth-preview-title">番茄专注 · 深度执行</span>
                        <span className="dw-badge-subtle font-mono">25m × 2</span>
                      </div>
                      <span className="tv-auth-preview-meta font-mono tabular-nums">14:00 – 15:00 · 60m</span>
                    </div>
                  </div>
                </div>

                <div className="tv-auth-preview-row">
                  <span className="tv-auth-preview-hour font-mono tabular-nums">16:30</span>
                  <div className="tv-auth-preview-block ev-amber">
                    <span className="tv-auth-preview-bar" />
                    <div className="tv-auth-preview-body">
                      <div className="tv-auth-preview-head">
                        <span className="tv-auth-preview-title">每日复盘与明日安排</span>
                        <span className="dw-badge-multi">重复</span>
                      </div>
                      <span className="tv-auth-preview-meta font-mono tabular-nums">16:30 – 17:15 · 45m</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="tv-auth-progress">
                <div className="tv-auth-progress-head">
                  <span className="tv-auth-progress-label">当日进度</span>
                  <span className="tv-auth-progress-stats font-mono tabular-nums">
                    2 / 3 已完成 · 专注 50m
                  </span>
                </div>
                <div className="tv-auth-progress-track">
                  <div className="tv-auth-progress-fill" />
                </div>
              </div>
            </div>

            <footer className="tv-auth-showcase-foot">
              <span className="tv-auth-pillar">
                <i style={{ background: "var(--w-tag-blue)" }} />
                日程时间轴
              </span>
              <span className="tv-auth-pillar">
                <i style={{ background: "var(--w-tag-emerald)" }} />
                重复与专注
              </span>
              <span className="tv-auth-pillar">
                <i style={{ background: "var(--w-tag-amber)" }} />
                独立多用户空间
              </span>
            </footer>
          </aside>

          {/* Right Form Panel — Reuses Main-App Segmented Switcher, Labels, Inputs & Buttons */}
          <div className="tv-auth-pane">
            <header className="tv-auth-pane-head">
              <div className="tv-auth-mobile-date tabular-nums">{todayLabel} · {subtitle}</div>
              <h1 id="tv-auth-title" className="tv-auth-title">
                {firstRun
                  ? "初始化 Time Viewer"
                  : mode === "login"
                    ? "登录工作台"
                    : needsInvite
                      ? "凭邀请码加入"
                      : "创建新账号"}
              </h1>
              <p className="tv-auth-sub">
                {firstRun
                  ? "把待办放进真实的一天，创建首位管理员账号以启用工作台。"
                  : mode === "login"
                    ? "输入账号密码以继续访问你的专属时间轴与专注记录。"
                    : needsInvite
                      ? "当前站点采用邀请制，请输入管理员签发的邀请码创建独立空间。"
                      : "注册后将自动为你初始化独立的标签、日程与番茄钟空间。"}
              </p>
            </header>

            {firstRun ? (
              <div className="tv-auth-banner">
                <strong>首次初始化：</strong>
                首个注册账号将自动成为系统管理员，之后可在「设置 → 账号与成员」签发邀请码。
              </div>
            ) : (
              <div className="tv-auth-seg" role="tablist" aria-label="登录或注册">
                <span
                  className={`tv-auth-seg-thumb${mode === "register" ? " is-right" : ""}`}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "login"}
                  className={`tv-auth-seg-btn${mode === "login" ? " is-active" : ""}`}
                  onClick={() => {
                    setMode("login");
                    setError("");
                  }}
                >
                  登录
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "register"}
                  className={`tv-auth-seg-btn${mode === "register" ? " is-active" : ""}`}
                  onClick={() => {
                    setMode("register");
                    setError("");
                  }}
                >
                  {needsInvite ? "邀请码注册" : "注册新账号"}
                </button>
              </div>
            )}

            <form className="tv-auth-form" onSubmit={(e) => void handleSubmit(e)}>
              {mode === "register" ? (
                <>
                  <div className="tv-auth-row-2">
                    <div className="tv-auth-field">
                      <label className="dw-field-label" htmlFor="tv-auth-username">
                        用户名
                      </label>
                      <input
                        id="tv-auth-username"
                        type="text"
                        className="dw-input tv-auth-input"
                        autoComplete="username"
                        autoFocus
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="小写字母、数字或 _ -"
                        disabled={busy}
                        required
                      />
                    </div>

                    <div className="tv-auth-field">
                      <label className="dw-field-label" htmlFor="tv-auth-display-name">
                        显示名称 <span className="tv-auth-optional">（可选）</span>
                      </label>
                      <input
                        id="tv-auth-display-name"
                        type="text"
                        className="dw-input tv-auth-input"
                        autoComplete="nickname"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="例如：Alex"
                        disabled={busy}
                      />
                    </div>
                  </div>

                  <div className="tv-auth-row-2">
                    <div className="tv-auth-field">
                      <label className="dw-field-label" htmlFor="tv-auth-password">
                        密码
                      </label>
                      <input
                        id="tv-auth-password"
                        type="password"
                        className="dw-input tv-auth-input"
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="至少 8 位字符"
                        disabled={busy}
                        required
                      />
                    </div>

                    <div className="tv-auth-field">
                      <label className="dw-field-label" htmlFor="tv-auth-confirm-password">
                        确认密码
                      </label>
                      <input
                        id="tv-auth-confirm-password"
                        type="password"
                        className="dw-input tv-auth-input"
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="再次输入密码"
                        disabled={busy}
                        required
                      />
                    </div>
                  </div>

                  {needsInvite && (
                    <div className="tv-auth-field">
                      <label className="dw-field-label" htmlFor="tv-auth-invite-code">
                        邀请码
                      </label>
                      <input
                        id="tv-auth-invite-code"
                        type="text"
                        className="dw-input tv-auth-input font-mono tv-auth-code-input"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        placeholder="TV-XXXX-XXXX-XXXX"
                        disabled={busy}
                        required
                      />
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="tv-auth-field">
                    <label className="dw-field-label" htmlFor="tv-auth-username">
                      用户名
                    </label>
                    <input
                      id="tv-auth-username"
                      type="text"
                      className="dw-input tv-auth-input"
                      autoComplete="username"
                      autoFocus
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="3–32 位小写字母、数字或 _ - ."
                      disabled={busy}
                      required
                    />
                  </div>

                  <div className="tv-auth-field">
                    <label className="dw-field-label" htmlFor="tv-auth-password">
                      密码
                    </label>
                    <input
                      id="tv-auth-password"
                      type="password"
                      className="dw-input tv-auth-input"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="至少 8 位字符"
                      disabled={busy}
                      required
                    />
                  </div>
                </>
              )}

              {error && (
                <div className="tv-auth-error" role="alert">
                  {error}
                </div>
              )}

              <button type="submit" className="dw-btn-primary tv-auth-submit" disabled={busy}>
                {busy
                  ? "请稍候…"
                  : firstRun
                    ? "创建管理员账号并进入"
                    : mode === "login"
                      ? "进入工作台"
                      : "完成注册并进入"}
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
