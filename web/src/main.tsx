import { Component, StrictMode, type ErrorInfo, type ReactNode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { getAuthStatus, logoutAccount, onUnauthorized } from "./api/client";
import { AuthGate } from "./components/AuthGate";
import type { AuthStatus, AuthUser } from "./types/timeviewer";
import "./assets/fonts/fonts.css";
import "./styles/tokens.css";
import "./styles/controls.css";
import "./styles/shell.css";
import "./styles/workbench.css";
import "./styles/overlays.css";
import "./styles/modules.css";
import "./styles/notes.css";
import "./styles/insights.css";
import "./styles/focus-history.css";
import "./styles/pomodoro.css";
import "./styles/capture-notes.css";
import "./styles/trash.css";
import "./styles/web.css";

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[time-viewer] uncaught render error", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        style={{
          boxSizing: "border-box",
          width: "100%",
          minHeight: "100vh",
          padding: "24px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 360,
            padding: "18px 20px",
            borderRadius: "var(--w-radius-lg, 12px)",
            background: "var(--w-card, #ffffff)",
            border: "1px solid var(--w-card-border, rgba(128,128,128,0.28))",
            color: "var(--w-text, #172b4d)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
            boxShadow: "0 10px 24px rgba(0, 0, 0, 0.16)",
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 600 }}>界面遇到异常，已自动拦截</div>
          <div style={{ fontSize: 12.5, color: "var(--w-text-2)", wordBreak: "break-word", lineHeight: 1.5 }}>
            {this.state.error.message || "渲染异常"}
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="dw-btn-ghost" onClick={() => this.setState({ error: null })}>
              重试渲染
            </button>
            <button type="button" className="dw-btn-primary" onClick={() => window.location.reload()}>
              重新加载
            </button>
          </div>
        </div>
      </div>
    );
  }
}

function AppRoot() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [loadError, setLoadError] = useState("");

  const refreshAuth = useCallback(async () => {
    setLoadError("");
    try {
      const next = await getAuthStatus();
      setAuthStatus(next);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    // Proactively retire any legacy v1.5 PWA Service Worker & CacheStorage entries.
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
        .catch(() => {});
    }
    if ("caches" in window) {
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .catch(() => {});
    }
    void refreshAuth();
    return onUnauthorized(() => {
      setAuthStatus((prev) =>
        prev ? { ...prev, authenticated: false, user: null } : prev,
      );
    });
  }, [refreshAuth]);

  const handleAuthenticated = useCallback((user: AuthUser) => {
    setAuthStatus((prev) => ({
      initialized: true,
      allowOpenRegister: prev?.allowOpenRegister ?? false,
      authenticated: true,
      user,
    }));
  }, []);

  const handleLogout = useCallback(async () => {
    await logoutAccount().catch(() => {});
    setAuthStatus((prev) =>
      prev
        ? { ...prev, authenticated: false, user: null }
        : { initialized: true, allowOpenRegister: false, authenticated: false, user: null },
    );
  }, []);

  if (loadError) {
    return (
      <div className="win-app tv-auth-app">
        <header className="dw-titlebar tv-auth-titlebar">
          <div className="dw-brand">
            <div className="dw-brand-logo">
              <img src="/logo.svg" alt="" width={26} height={26} />
            </div>
            <span className="dw-brand-name">Time Viewer</span>
          </div>
        </header>
        <main className="tv-auth-stage">
          <section className="tv-auth-status-card" role="alert">
            <h1 className="tv-auth-title">无法连接到 Time Viewer 服务</h1>
            <p className="tv-auth-sub">{loadError}</p>
            <button type="button" className="dw-btn-primary tv-auth-submit" onClick={() => void refreshAuth()}>
              重新连接
            </button>
          </section>
        </main>
      </div>
    );
  }

  if (!authStatus) {
    return (
      <div className="win-app tv-auth-app">
        <main className="startup" aria-busy="true">
          <img className="startup-logo" src="/logo.svg" alt="" width={56} height={56} />
          <h1>Time Viewer</h1>
          <p className="startup-copy">把待办放进真实的一天。</p>
          <p className="startup-status" role="status">
            <span className="startup-spinner" aria-hidden="true" />
            正在检查会话状态…
          </p>
        </main>
      </div>
    );
  }

  if (!authStatus.authenticated || !authStatus.user) {
    return <AuthGate status={authStatus} onAuthenticated={handleAuthenticated} />;
  }

  return (
    <App
      key={authStatus.user.id}
      user={authStatus.user}
      onUserChange={(user) =>
        setAuthStatus((prev) => (prev ? { ...prev, user } : prev))
      }
      onLogout={handleLogout}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <AppRoot />
    </AppErrorBoundary>
  </StrictMode>,
);
