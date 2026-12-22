import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  changePassword,
  createInviteCode,
  listAdminUsers,
  listInviteCodes,
  revokeInviteCode,
  updateDisplayName,
} from "../api/client";
import type { AuthUser, InviteCode } from "../types/timeviewer";
import { copyTextToClipboard } from "../utils/clipboard";

interface AccountSettingsSectionProps {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => Promise<void>;
  onNotify: (message: string, isError?: boolean) => void;
}

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "short",
});

export function AccountSettingsSection({
  user,
  onUserUpdated,
  onLogout,
  onNotify,
}: AccountSettingsSectionProps) {
  const isAdmin = user.role === "admin";
  const [displayName, setDisplayName] = useState(user.displayName);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  const [invites, setInvites] = useState<InviteCode[]>([]);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [inviteNote, setInviteNote] = useState("");
  const [inviteDays, setInviteDays] = useState(7);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [loadingAdmin, setLoadingAdmin] = useState(false);

  useEffect(() => {
    setDisplayName(user.displayName);
  }, [user.displayName]);

  const loadAdminData = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingAdmin(true);
    try {
      const [inviteList, userList] = await Promise.all([
        listInviteCodes(),
        listAdminUsers(),
      ]);
      setInvites(inviteList);
      setUsers(userList);
    } catch (err) {
      onNotify(`加载邀请管理失败：${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setLoadingAdmin(false);
    }
  }, [isAdmin, onNotify]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await updateDisplayName(displayName);
      onUserUpdated(updated);
      onNotify("已更新显示名称");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      onNotify("新密码至少需要 8 位字符", true);
      return;
    }
    setSavingPassword(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      onNotify("密码已更新");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleCreateInvite(e: FormEvent) {
    e.preventDefault();
    setCreatingInvite(true);
    try {
      const created = await createInviteCode({
        note: inviteNote.trim(),
        expiresInDays: inviteDays > 0 ? inviteDays : null,
      });
      setInvites((prev) => [created, ...prev]);
      setInviteNote("");
      await copyTextToClipboard(created.code).catch(() => {});
      onNotify(`已生成邀请码并复制：${created.code}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setCreatingInvite(false);
    }
  }

  async function handleRevokeInvite(code: string) {
    try {
      await revokeInviteCode(code);
      setInvites((prev) =>
        prev.map((item) => (item.code === code ? { ...item, revoked: true } : item)),
      );
      onNotify(`已作废邀请码 ${code}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    }
  }

  return (
    <div className="dw-settings-card">
      <div id="dw-settings-heading-account" className="dw-settings-card-title">
        账号与多用户管理
      </div>

      <div className="dw-settings-row">
        <div>
          <div className="dw-settings-row-title">
            {user.displayName}
            <span className="tv-role-pill">{isAdmin ? "管理员" : "成员"}</span>
          </div>
          <div className="dw-settings-row-sub">
            用户名：@{user.username} · 当前工作区数据与其他成员完全隔离
          </div>
        </div>
        <button type="button" className="dw-btn-danger-outline" onClick={() => void onLogout()}>
          退出登录
        </button>
      </div>

      <form className="tv-settings-inline-form" onSubmit={(e) => void handleSaveProfile(e)}>
        <div className="dw-settings-row-title">修改显示名称</div>
        <div className="tv-settings-inline-row">
          <input
            type="text"
            className="dw-input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={40}
            placeholder="输入显示名称"
          />
          <button type="submit" className="dw-btn-ghost" disabled={savingProfile}>
            {savingProfile ? "保存中…" : "保存名称"}
          </button>
        </div>
      </form>

      <form className="tv-settings-inline-form" onSubmit={(e) => void handleChangePassword(e)}>
        <div className="dw-settings-row-title">修改登录密码</div>
        <div className="tv-settings-inline-row">
          <input
            type="password"
            className="dw-input"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="当前密码"
          />
          <input
            type="password"
            className="dw-input"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="新密码（至少 8 位）"
          />
          <button
            type="submit"
            className="dw-btn-ghost"
            disabled={savingPassword || !currentPassword || !newPassword}
          >
            {savingPassword ? "更新中…" : "更新密码"}
          </button>
        </div>
      </form>

      {isAdmin && (
        <div className="tv-admin-block">
          <div className="dw-settings-row-title">邀请码管理（共 {users.length} 名成员）</div>
          <form className="tv-settings-inline-row" onSubmit={(e) => void handleCreateInvite(e)}>
            <input
              type="text"
              className="dw-input"
              value={inviteNote}
              onChange={(e) => setInviteNote(e.target.value)}
              placeholder="备注（如：给朋友注册）"
              maxLength={100}
            />
            <select
              className="dw-input tv-invite-days"
              aria-label="有效期"
              value={inviteDays}
              onChange={(e) => setInviteDays(Number(e.target.value))}
            >
              <option value={1}>1 天有效</option>
              <option value={7}>7 天有效</option>
              <option value={30}>30 天有效</option>
              <option value={0}>长期有效</option>
            </select>
            <button type="submit" className="dw-btn-primary" disabled={creatingInvite}>
              {creatingInvite ? "生成中…" : "生成邀请码"}
            </button>
          </form>

          {loadingAdmin ? (
            <div className="dw-settings-row-sub">正在载入邀请码列表…</div>
          ) : invites.length === 0 ? (
            <div className="dw-settings-row-sub">尚未生成邀请码。点击上方按钮生成一次性注册邀请码。</div>
          ) : (
            <div className="tv-invite-list">
              {invites.map((inv) => {
                const used = Boolean(inv.usedBy);
                const statusLabel = inv.revoked
                  ? "已作废"
                  : used
                    ? `已由 @${inv.usedByUsername ?? "成员"} 使用`
                    : inv.expiresAt
                      ? `有效期至 ${dateFormatter.format(new Date(inv.expiresAt))}`
                      : "可用";
                return (
                  <div key={inv.code} className="tv-invite-item">
                    <div className="tv-invite-main">
                      <code className="tv-invite-code font-mono">{inv.code}</code>
                      {inv.note && <span className="tv-invite-note">{inv.note}</span>}
                      <span className="dw-settings-row-sub">{statusLabel}</span>
                    </div>
                    <div className="tv-invite-actions">
                      {!inv.revoked && !used && (
                        <>
                          <button
                            type="button"
                            className="dw-btn-ghost"
                            onClick={() => {
                              void copyTextToClipboard(inv.code)
                                .then((ok) => onNotify(ok ? "已复制邀请码" : "复制失败", !ok));
                            }}
                          >
                            复制
                          </button>
                          <button
                            type="button"
                            className="dw-btn-danger-outline"
                            onClick={() => void handleRevokeInvite(inv.code)}
                          >
                            作废
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
