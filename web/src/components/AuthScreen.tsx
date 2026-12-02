import { Loader2, Moon, Sparkles, Sun, UserPlus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useAuthStatusQuery, useLoginMutation, useRegisterMutation } from "@/api/auth";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/appStore";

type AuthMode = "login" | "register";

export function AuthScreen() {
  const theme = useAppStore((state) => state.theme);
  const toggleTheme = useAppStore((state) => state.toggleTheme);

  const statusQuery = useAuthStatusQuery();
  const loginMutation = useLoginMutation();
  const registerMutation = useRegisterMutation();

  const initialized = statusQuery.data?.initialized ?? true;
  const openRegister = statusQuery.data?.open_register ?? false;

  const [selectedMode, setSelectedMode] = useState<AuthMode>("login");
  const mode: AuthMode = initialized ? selectedMode : "register";

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const isSubmitting = loginMutation.isPending || registerMutation.isPending;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);

    const trimmedUsername = username.trim();
    if (!trimmedUsername || !password) {
      setLocalError("请填写用户名和密码");
      return;
    }

    try {
      if (mode === "login") {
        await loginMutation.mutateAsync({
          username: trimmedUsername,
          password,
        });
        return;
      }

      if (password.length < 8) {
        setLocalError("密码长度至少需要 8 位");
        return;
      }

      await registerMutation.mutateAsync({
        username: trimmedUsername,
        display_name: displayName.trim() || trimmedUsername,
        password,
        ...(inviteCode.trim() ? { invite_code: inviteCode.trim() } : {}),
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setLocalError(err.message);
      } else {
        setLocalError("请求失败，请确认后端服务已连接数据库");
      }
    }
  };

  return (
    <div className="relative flex min-h-full items-center justify-center bg-[var(--tv-bg)] px-4 py-10 text-[var(--tv-text)]">
      <div className="fixed top-4 right-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={theme === "light" ? "切换至暖暗夜模式" : "切换至暖米白模式"}
        >
          {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </Button>
      </div>

      <div className="tv-card w-full max-w-md p-7 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <img src="/icon.svg" alt="time-viewer" className="h-12 w-12 rounded-2xl shadow-xs" />
          <h1 className="mt-4 text-xl font-semibold tracking-tight">time-viewer</h1>
          <p className="mt-1.5 text-sm text-[var(--tv-text-muted)]">
            {statusQuery.isLoading
              ? "正在连接你的生活手账空间..."
              : !initialized
                ? "首次启动 · 创建管理员账号并开启你的个人空间"
                : "温暖轻盈的个人与小圈子时间看板"}
          </p>
        </div>

        {statusQuery.isError && (
          <div className="mt-5 rounded-xl border border-rose-300/60 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-200">
            无法获取系统认证状态，请检查后端服务与 PostgreSQL 连接配置。
          </div>
        )}

        {initialized && (
          <div className="mt-6 grid grid-cols-2 rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] p-1">
            {(
              [
                { id: "login", label: "账号登录" },
                { id: "register", label: openRegister ? "注册账号" : "受邀注册" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSelectedMode(tab.id);
                  setLocalError(null);
                }}
                className={cn(
                  "cursor-pointer rounded-full py-1.5 text-xs font-medium transition-colors",
                  mode === tab.id
                    ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                    : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {!initialized && !statusQuery.isLoading && (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl bg-[var(--tv-primary-soft)]/70 px-3.5 py-3 text-xs leading-relaxed text-[var(--tv-text)]">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[var(--tv-primary)]" />
            <span>
              当前尚未初始化账号。第一个注册的账号将自动成为系统管理员，并自动为你建立私密的「个人日常」空间。
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="tv-username" className="block text-xs font-medium text-[var(--tv-text-muted)]">
              用户名
            </label>
            <input
              id="tv-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="例如：alex（3-32 位字母/数字/下划线）"
              className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-[var(--tv-primary)]"
              required
            />
          </div>

          {mode === "register" && (
            <div className="space-y-1.5">
              <label htmlFor="tv-display-name" className="block text-xs font-medium text-[var(--tv-text-muted)]">
                昵称（在共同项目中展示）
              </label>
              <input
                id="tv-display-name"
                type="text"
                autoComplete="nickname"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="例如：阿明"
                className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-[var(--tv-primary)]"
                required
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="tv-password" className="block text-xs font-medium text-[var(--tv-text-muted)]">
              密码
            </label>
            <input
              id="tv-password"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "register" ? "至少 8 位字符" : "请输入密码"}
              className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-[var(--tv-primary)]"
              required
            />
          </div>

          {mode === "register" && initialized && !openRegister && (
            <div className="space-y-1.5">
              <label htmlFor="tv-invite-code" className="block text-xs font-medium text-[var(--tv-text-muted)]">
                系统注册邀请码
              </label>
              <input
                id="tv-invite-code"
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="向管理员获取一次性邀请码"
                className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2.5 font-mono text-sm outline-none transition-colors focus:border-[var(--tv-primary)]"
                required
              />
            </div>
          )}

          {localError && (
            <p className="rounded-xl border border-rose-300/60 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-200">
              {localError}
            </p>
          )}

          <Button type="submit" className="w-full py-2.5" disabled={isSubmitting || statusQuery.isLoading}>
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                处理中...
              </>
            ) : !initialized ? (
              <>
                <UserPlus className="h-4 w-4" />
                创建管理员并进入
              </>
            ) : mode === "login" ? (
              "登录进入看板"
            ) : (
              "完成注册并进入"
            )}
          </Button>
        </form>
      </div>
    </div>
  );
}
