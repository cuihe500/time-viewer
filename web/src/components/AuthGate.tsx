import { FormEvent, useState } from "react";
import { loginAccount, registerAccount } from "../api/client";
import { Logo } from "../logo";
import type { AuthStatus, AuthUser } from "../types/timeviewer";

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
    <main className="tv-auth-shell">
      <section className="tv-auth-card" aria-labelledby="tv-auth-title">
        <header className="tv-auth-head">
          <div className="tv-auth-logo">
            <Logo />
          </div>
          <div>
            <h1 id="tv-auth-title" className="tv-auth-title">
              Time Viewer
            </h1>
            <p className="tv-auth-sub">把待办放进真实的一天 · 跨平台时间编织工作台</p>
          </div>
        </header>

        {firstRun ? (
          <div className="tv-auth-banner">
            首次初始化：创建首个账号将自动成为系统管理员，之后可签发邀请码邀请其他成员使用各自独立工作区。
          </div>
        ) : (
          <div className="tv-auth-tabs" role="tablist" aria-label="登录或注册">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={mode === "login" ? "is-active" : ""}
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
              className={mode === "register" ? "is-active" : ""}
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
          <label className="tv-auth-field">
            <span>用户名</span>
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="3–32 位小写字母、数字或 _ - ."
              disabled={busy}
              required
            />
          </label>

          {mode === "register" && (
            <label className="tv-auth-field">
              <span>显示名称（可选）</span>
              <input
                type="text"
                autoComplete="nickname"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="例如：Alex"
                disabled={busy}
              />
            </label>
          )}

          <label className="tv-auth-field">
            <span>密码</span>
            <input
              type="password"
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 8 位字符"
              disabled={busy}
              required
            />
          </label>

          {mode === "register" && (
            <label className="tv-auth-field">
              <span>确认密码</span>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="再次输入密码"
                disabled={busy}
                required
              />
            </label>
          )}

          {mode === "register" && needsInvite && (
            <label className="tv-auth-field">
              <span>邀请码</span>
              <input
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="例如：TV-XXXX-XXXX-XXXX"
                disabled={busy}
                required
              />
            </label>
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
                  ? "登录工作台"
                  : "完成注册并进入"}
          </button>
        </form>
      </section>
    </main>
  );
}
