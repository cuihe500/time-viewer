import { ChevronDown, ChevronRight, MessageSquareText, Send, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  type ItemAIMeta,
  type ItemComment,
  useCreateItemCommentMutation,
  useDeleteItemCommentMutation,
} from "@/api/items";
import { UserAvatar } from "@/components/ItemBadges";
import { Button } from "@/components/ui/button";

function formatCommentTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${m}-${day} ${hh}:${mm}`;
}

export function ItemCommentsSection({
  itemId,
  comments,
  currentUserId,
  isProjectOwner,
  aiMeta,
}: {
  itemId: string;
  comments: ItemComment[];
  currentUserId: string;
  isProjectOwner: boolean;
  aiMeta: ItemAIMeta;
}) {
  const [content, setContent] = useState("");
  const [sourceOpen, setSourceOpen] = useState(false);

  const createComment = useCreateItemCommentMutation();
  const deleteComment = useDeleteItemCommentMutation();

  const sourceSnippet = typeof aiMeta.source_snippet === "string" ? aiMeta.source_snippet.trim() : "";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) return;
    createComment.mutate(
      { itemId, content: trimmed },
      { onSuccess: () => setContent("") },
    );
  };

  return (
    <div className="space-y-5 border-t border-[var(--tv-border)] pt-5">
      {/* 原始溯源折叠区（承接 Slice 3 AI 语音/聊天拆解溯源） */}
      <section className="rounded-xl border border-[var(--tv-border)]/80 bg-[var(--tv-bg)]/60">
        <button
          type="button"
          onClick={() => setSourceOpen((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
            原始语音 / 聊天溯源
          </span>
          {sourceOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
        {sourceOpen && (
          <div className="border-t border-[var(--tv-border)]/70 px-3.5 py-3 text-xs leading-relaxed text-[var(--tv-text-muted)]">
            {sourceSnippet ? (
              <p className="whitespace-pre-wrap">{sourceSnippet}</p>
            ) : (
              <p className="text-[var(--tv-text-subtle)]">
                该事项为手动录入。后续通过 AI 语音/聊天记录拆解生成的事项，将在此完整保留原始转写与上下文片段。
              </p>
            )}
          </div>
        )}
      </section>

      {/* 轻量便签备注区 */}
      <section className="space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--tv-text-muted)]">
          <MessageSquareText className="h-3.5 w-3.5" />
          轻量备注（{comments.length}）
        </div>

        {comments.length === 0 ? (
          <p className="text-xs text-[var(--tv-text-subtle)]">
            暂无备注，可记录补充链接、方案变更或给协作者留个便签。
          </p>
        ) : (
          <ul className="space-y-2.5">
            {comments.map((comment) => {
              const canDelete = comment.author.user_id === currentUserId || isProjectOwner;
              return (
                <li
                  key={comment.id}
                  className="group rounded-xl border border-[var(--tv-border)]/70 bg-[var(--tv-bg)]/70 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <UserAvatar
                        displayName={comment.author.display_name}
                        color={comment.author.avatar_color}
                        size="xs"
                      />
                      <span className="text-xs font-medium text-[var(--tv-text)]">
                        {comment.author.display_name}
                      </span>
                      <span className="text-[11px] text-[var(--tv-text-subtle)]">
                        {formatCommentTime(comment.created_at)}
                      </span>
                    </div>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => deleteComment.mutate({ itemId, commentId: comment.id })}
                        className="cursor-pointer rounded-md p-1 text-[var(--tv-text-subtle)] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[var(--tv-surface-subtle)] hover:text-rose-600"
                        aria-label="删除备注"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-[var(--tv-text)]">
                    {comment.content}
                  </p>
                </li>
              );
            })}
          </ul>
        )}

        <form onSubmit={handleSubmit} className="space-y-2">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="写下备注、补充链接或最新进展..."
            className="w-full resize-none rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs leading-relaxed text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:border-[var(--tv-primary)] focus:outline-none"
          />
          <div className="flex justify-end">
            <Button type="submit" size="sm" variant="primary" disabled={!content.trim() || createComment.isPending}>
              <Send className="h-3.5 w-3.5" />
              发表备注
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
