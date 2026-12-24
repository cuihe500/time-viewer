import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { Note, NoteGroup, NoteInput } from "../types/timeviewer";
import { copyTextToClipboard } from "../utils/clipboard";
import { formatDateShortCn, formatRelativeTimestamp, todayDateStr } from "../utils/dateUtils";
import {
  applyMarkdownSnippet,
  continueMarkdownListOnEnter,
  extractMarkdownHeadings,
  getNoteContentStats,
  getNoteDisplayTitle,
  getNoteExcerpt,
  indentMarkdownLines,
  type MarkdownSnippetKind,
} from "../utils/markdownNote";
import type { NotesEditorViewMode, NotesViewSnapshot } from "../utils/workspaceViewState";
import { FluentDatePicker } from "./FluentDatePicker";
import { NoteGroupPicker } from "./NoteGroupPicker";
import { RichMarkdownEditor, type RichMarkdownEditorHandle } from "./RichMarkdownEditor";

interface NotesViewProps {
  flushRef: MutableRefObject<(() => Promise<boolean>) | null>;
  appending: boolean;
  revealNoteId: string | null;
  onRevealed: (id: null) => void;
  notes: Note[];
  noteGroups: NoteGroup[];
  todayDate: string;
  initialSnapshot?: NotesViewSnapshot;
  snapshotGetterRef?: MutableRefObject<(() => NotesViewSnapshot) | null>;
  onCreateNote: (input: NoteInput) => Promise<Note | null>;
  onUpdateNote: (noteId: string, input: NoteInput) => Promise<Note | null>;
  onMoveNoteToGroup: (noteId: string, groupId: string) => Promise<Note | null>;
  onDeleteNote: (note: Note) => Promise<boolean>;
  onConvertToTask: (note: Note) => void;
  onCreateNoteGroup: (name: string) => Promise<NoteGroup | null>;
  onUpdateNoteGroup: (groupId: string, name: string) => Promise<NoteGroup | null>;
  onDeleteNoteGroup: (groupId: string) => Promise<boolean>;
  onReorderNoteGroups: (groupIds: string[]) => Promise<boolean>;
  onNotify: (msg: string, isError?: boolean) => void;
}

interface NoteDraftState {
  noteId: string;
  title: string;
  content: string;
  tagId: string;
  groupId: string;
  pinned: boolean;
  linkedDate: string;
}

const SOURCE_SNIPPET_BUTTONS: { kind: MarkdownSnippetKind; label: string; title: string }[] = [
  { kind: "h1", label: "H1", title: "一级标题" },
  { kind: "h2", label: "H2", title: "二级标题" },
  { kind: "h3", label: "H3", title: "三级标题" },
  { kind: "bold", label: "B", title: "加粗 (Ctrl+B)" },
  { kind: "italic", label: "I", title: "斜体 (Ctrl+I)" },
  { kind: "strike", label: "S", title: "删除线" },
  { kind: "highlight", label: "高亮", title: "高亮 (==文字==)" },
  { kind: "check", label: "清单", title: "待办清单" },
  { kind: "ul", label: "列表", title: "无序列表" },
  { kind: "quote", label: "引用", title: "引用块" },
  { kind: "code", label: "代码", title: "代码块" },
  { kind: "table", label: "表格", title: "Markdown 表格" },
  { kind: "link", label: "链接", title: "插入链接 (Ctrl+K)" },
  { kind: "hr", label: "分割线", title: "水平分割线" },
];

function normalizeViewMode(mode?: string): NotesEditorViewMode {
  return mode === "source" ? "source" : "wysiwyg";
}

function toDraft(note: Note): NoteDraftState {
  return {
    noteId: note.id,
    title: note.title,
    content: note.content,
    tagId: note.tagId,
    groupId: note.groupId ?? "",
    pinned: note.pinned,
    linkedDate: note.linkedDate,
  };
}

function isSameAsNote(draft: NoteDraftState, note: Note): boolean {
  return (
    draft.title.trim() === note.title &&
    draft.content === note.content &&
    draft.tagId === note.tagId &&
    draft.groupId === (note.groupId ?? "") &&
    draft.pinned === note.pinned &&
    draft.linkedDate === note.linkedDate
  );
}

export function NotesView({
  flushRef,
  appending,
  revealNoteId,
  onRevealed,
  notes,
  noteGroups,
  todayDate,
  initialSnapshot,
  snapshotGetterRef,
  onCreateNote,
  onUpdateNote,
  onMoveNoteToGroup,
  onDeleteNote,
  onConvertToTask,
  onCreateNoteGroup,
  onUpdateNoteGroup,
  onDeleteNoteGroup,
  onReorderNoteGroups,
  onNotify,
}: NotesViewProps) {
  const [search, setSearch] = useState(initialSnapshot?.search ?? "");
  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [groupFilter, setGroupFilter] = useState(initialSnapshot?.groupFilter ?? "all");
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(
    initialSnapshot?.selectedNoteId ?? notes[0]?.id ?? null,
  );
  const [viewMode, setViewMode] = useState<NotesEditorViewMode>(() =>
    normalizeViewMode(initialSnapshot?.viewMode),
  );
  const [draft, setDraft] = useState<NoteDraftState | null>(() => {
    const initial = notes.find((n) => n.id === (initialSnapshot?.selectedNoteId ?? notes[0]?.id));
    return initial ? toDraft(initial) : null;
  });
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [creating, setCreating] = useState(false);
  const [deleteTargetNote, setDeleteTargetNote] = useState<Note | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outlinePos, setOutlinePos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [moreOpen, setMoreOpen] = useState(false);
  const [morePos, setMorePos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  // Group management states
  const [creatingGroupOpen, setCreatingGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [groupBusy, setGroupBusy] = useState(false);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renamingValue, setRenamingValue] = useState("");
  const [deleteTargetGroup, setDeleteTargetGroup] = useState<NoteGroup | null>(null);
  const [deletingGroup, setDeletingGroup] = useState(false);

  // Quick-move popover on a note card
  const [moveMenuNote, setMoveMenuNote] = useState<{ note: Note; top: number; left: number } | null>(null);

  // Pointer drag state for moving a note into a group
  const [draggingNote, setDraggingNote] = useState<{
    noteId: string;
    title: string;
    x: number;
    y: number;
    targetGroupId: string | null; // null = not over target; "" = ungrouped; "<id>" = group
  } | null>(null);

  // Pointer drag state for reordering groups
  const [draggingGroup, setDraggingGroup] = useState<{
    groupId: string;
    name: string;
    x: number;
    y: number;
    overGroupId: string | null;
    position: "before" | "after";
  } | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const richEditorRef = useRef<RichMarkdownEditorHandle>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const deleteGroupDialogRef = useRef<HTMLDialogElement>(null);
  const outlineBtnRef = useRef<HTMLButtonElement>(null);
  const outlinePopRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moveMenuRef = useRef<HTMLDivElement>(null);
  const newGroupInputRef = useRef<HTMLInputElement>(null);
  const renameGroupInputRef = useRef<HTMLInputElement>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const pendingDraftRef = useRef<NoteDraftState | null>(null);
  const suppressCardClickRef = useRef(false);
  const suppressGroupClickRef = useRef(false);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const noteGroupsRef = useRef(noteGroups);
  noteGroupsRef.current = noteGroups;
  const onUpdateNoteRef = useRef(onUpdateNote);
  onUpdateNoteRef.current = onUpdateNote;

  const viewRef = useRef<HTMLElement>(null);
  const savingRef = useRef<{ draft: NoteDraftState; result: Promise<boolean> } | null>(null);

  useLayoutEffect(() => {
    if (viewRef.current) viewRef.current.inert = appending;
  }, [appending]);

  const writeDraft = useCallback(async (target: NoteDraftState) => {
    const current = notesRef.current.find((n) => n.id === target.noteId);
    if (!current || isSameAsNote(target, current)) {
      if (pendingDraftRef.current === target) {
        pendingDraftRef.current = null;
        setSaveState("saved");
      }
      return true;
    }
    setSaveState("saving");
    const saved = await onUpdateNoteRef.current(target.noteId, {
      title: target.title,
      content: target.content,
      tagId: target.tagId,
      groupId: target.groupId,
      pinned: target.pinned,
      linkedDate: target.linkedDate,
    });
    if (saved) {
      if (pendingDraftRef.current === target) {
        pendingDraftRef.current = null;
        setSaveState("saved");
      }
      return true;
    }
    setSaveState("error");
    return false;
  }, []);

  // Blur, autosave and quick append can all request the same pending write.
  const persistDraft = useCallback((target: NoteDraftState | null) => {
    const saving = savingRef.current;
    if (!target || target === saving?.draft) return saving?.result ?? Promise.resolve(true);
    const result = saving ? saving.result.then(() => writeDraft(target)) : writeDraft(target);
    savingRef.current = { draft: target, result };
    void result.finally(() => {
      if (savingRef.current?.result === result) savingRef.current = null;
    });
    return result;
  }, [writeDraft]);

  const flushPendingSave = useCallback(async () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    return persistDraft(pendingDraftRef.current);
  }, [persistDraft]);

  useImperativeHandle(flushRef, () => flushPendingSave, [flushPendingSave]);

  useEffect(() => {
    if (!revealNoteId) return;
    let cancelled = false;
    let frame = 0;
    void flushPendingSave().then((saved) => {
      if (cancelled) return;
      const note = notesRef.current.find((item) => item.id === revealNoteId);
      if (!saved || !note) {
        onRevealed(null);
        return;
      }
      setSearch("");
      setGroupFilter("all");
      setSelectedNoteId(note.id);
      setDraft(toDraft(note));
      setViewMode("wysiwyg");
      frame = requestAnimationFrame(() => {
        listRef.current?.querySelector(".dw-note-card.is-selected")?.scrollIntoView({ block: "nearest" });
        richEditorRef.current?.focusEnd();
        onRevealed(null);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [revealNoteId, flushPendingSave, onRevealed]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (pendingDraftRef.current) {
        void persistDraft(pendingDraftRef.current);
      }
    };
  }, [persistDraft]);

  useEffect(() => {
    if (!snapshotGetterRef) return;
    snapshotGetterRef.current = () => ({
      search,
      groupFilter,
      selectedNoteId,
      viewMode,
      scrollTop: listRef.current?.scrollTop ?? 0,
    });
    return () => {
      snapshotGetterRef.current = null;
    };
  }, [snapshotGetterRef, search, groupFilter, selectedNoteId, viewMode]);

  useLayoutEffect(() => {
    if (!initialSnapshot || initialSnapshot.scrollTop <= 0 || !listRef.current) return;
    listRef.current.scrollTop = initialSnapshot.scrollTop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (creatingGroupOpen) {
      window.requestAnimationFrame(() => newGroupInputRef.current?.focus());
    }
  }, [creatingGroupOpen]);

  useEffect(() => {
    if (renamingGroupId) {
      window.requestAnimationFrame(() => {
        renameGroupInputRef.current?.focus();
        renameGroupInputRef.current?.select();
      });
    }
  }, [renamingGroupId]);

  // Dismiss outline / more / move popovers on outside click or Escape
  useEffect(() => {
    if (!outlineOpen && !moreOpen && !moveMenuNote) return;
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        outlineOpen &&
        !outlineBtnRef.current?.contains(target) &&
        !outlinePopRef.current?.contains(target)
      ) {
        setOutlineOpen(false);
      }
      if (
        moreOpen &&
        !moreBtnRef.current?.contains(target) &&
        !moreMenuRef.current?.contains(target)
      ) {
        setMoreOpen(false);
      }
      if (moveMenuNote && !moveMenuRef.current?.contains(target)) {
        setMoveMenuNote(null);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOutlineOpen(false);
        setMoreOpen(false);
        setMoveMenuNote(null);
      }
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [outlineOpen, moreOpen, moveMenuNote]);

  const groupMap = useMemo(() => new Map(noteGroups.map((g) => [g.id, g])), [noteGroups]);

  const effectiveGroupFilter = useMemo(() => {
    if (groupFilter === "all" || groupFilter === "__ungrouped__") return groupFilter;
    return groupMap.has(groupFilter) ? groupFilter : "all";
  }, [groupFilter, groupMap]);

  const { groupCounts, ungroupedCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let ungrouped = 0;
    for (const note of notes) {
      const resolvedGroupId = draft && draft.noteId === note.id ? draft.groupId : (note.groupId ?? "");
      if (resolvedGroupId && groupMap.has(resolvedGroupId)) {
        counts.set(resolvedGroupId, (counts.get(resolvedGroupId) ?? 0) + 1);
      } else {
        ungrouped += 1;
      }
    }
    return { groupCounts: counts, ungroupedCount: ungrouped };
  }, [notes, draft, groupMap]);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((note) => {
      const effectiveGroupId = draft && draft.noteId === note.id ? draft.groupId : (note.groupId ?? "");
      if (effectiveGroupFilter === "__ungrouped__" && effectiveGroupId && groupMap.has(effectiveGroupId)) {
        return false;
      }
      if (
        effectiveGroupFilter !== "all" &&
        effectiveGroupFilter !== "__ungrouped__" &&
        effectiveGroupId !== effectiveGroupFilter
      ) {
        return false;
      }
      // Editing the matched words must not switch the editor to a different note mid-keystroke.
      if (q && note.id !== editingMatchId) {
        const title = draft && draft.noteId === note.id ? draft.title : note.title;
        const content = draft && draft.noteId === note.id ? draft.content : note.content;
        const groupName = effectiveGroupId ? (groupMap.get(effectiveGroupId)?.name ?? "") : "未分组";
        const hay = `${title}\n${content}\n${groupName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notes, search, effectiveGroupFilter, draft, groupMap, editingMatchId]);

  const activeNote = useMemo(() => {
    return filteredNotes.find((note) => note.id === selectedNoteId) ?? filteredNotes[0] ?? null;
  }, [filteredNotes, selectedNoteId]);

  useEffect(() => {
    if (!activeNote) {
      if (selectedNoteId !== null) setSelectedNoteId(null);
      if (draft !== null) setDraft(null);
      return;
    }
    if (selectedNoteId !== activeNote.id) {
      setSelectedNoteId(activeNote.id);
    }
    if (!draft || draft.noteId !== activeNote.id || (!pendingDraftRef.current && draft.content !== activeNote.content)) {
      setDraft(toDraft(activeNote));
      setSaveState("saved");
    }
  }, [activeNote, selectedNoteId, draft]);

  useEffect(() => {
    const dlg = deleteDialogRef.current;
    if (!dlg) return;
    if (deleteTargetNote) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [deleteTargetNote]);

  useEffect(() => {
    const dlg = deleteGroupDialogRef.current;
    if (!dlg) return;
    if (deleteTargetGroup) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [deleteTargetGroup]);

  const scheduleDraftSave = useCallback(
    (next: NoteDraftState, immediate = false) => {
      setDraft(next);
      if (search.trim()) setEditingMatchId(next.noteId);
      pendingDraftRef.current = next;
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (immediate) {
        void persistDraft(next);
      } else {
        setSaveState("saving");
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          void persistDraft(pendingDraftRef.current);
        }, 420);
      }
    },
    [persistDraft, search],
  );

  useEffect(() => {
    setEditingMatchId(null);
  }, [search, effectiveGroupFilter, selectedNoteId]);

  const handleSelectNote = useCallback(
    async (noteId: string) => {
      if (noteId === activeNote?.id) return;
      if (!(await flushPendingSave())) return;
      const target = notesRef.current.find((n) => n.id === noteId);
      setSelectedNoteId(noteId);
      setDraft(target ? toDraft(target) : null);
      setSaveState("saved");
      setOutlineOpen(false);
      setMoreOpen(false);
      setMoveMenuNote(null);
    },
    [activeNote?.id, flushPendingSave],
  );

  const handleCreate = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    try {
      if (!(await flushPendingSave())) return;
      const initialGroup =
        effectiveGroupFilter !== "all" && effectiveGroupFilter !== "__ungrouped__" ? effectiveGroupFilter : "";
      const created = await onCreateNote({
        title: "",
        content: "",
        tagId: "",
        groupId: initialGroup,
        pinned: false,
        linkedDate: todayDate,
      });
      if (created) {
        setSearch("");
        setSelectedNoteId(created.id);
        setDraft(toDraft(created));
        setViewMode("wysiwyg");
        setSaveState("saved");
        window.requestAnimationFrame(() => titleInputRef.current?.focus());
      }
    } finally {
      setCreating(false);
    }
  }, [creating, flushPendingSave, onCreateNote, effectiveGroupFilter, todayDate]);

  const handleMoveNote = useCallback(
    async (noteId: string, targetGroupId: string) => {
      const currentNote = notesRef.current.find((n) => n.id === noteId);
      if (!currentNote) return;
      const currentGroupId = draft?.noteId === noteId ? draft.groupId : (currentNote.groupId ?? "");
      if (currentGroupId === targetGroupId) return;

      if (!(await flushPendingSave())) return;
      const moved = await onMoveNoteToGroup(noteId, targetGroupId);
      if (moved) {
        const nextFilter = moved.groupId ? moved.groupId : "__ungrouped__";
        const targetLabel = moved.groupId ? (groupMap.get(moved.groupId)?.name ?? "分组") : "未分组";
        const q = search.trim().toLowerCase();
        if (q) {
          const hay = `${moved.title}\n${moved.content}\n${targetLabel}`.toLowerCase();
          if (!hay.includes(q)) setSearch("");
        }
        setGroupFilter(nextFilter);
        setSelectedNoteId(moved.id);
        setDraft(toDraft(moved));
        if (pendingDraftRef.current?.noteId === moved.id) {
          pendingDraftRef.current = null;
        }
        setSaveState("saved");
        setOutlineOpen(false);
        setMoreOpen(false);
        setMoveMenuNote(null);
        window.requestAnimationFrame(() => {
          const cards = listRef.current?.querySelectorAll<HTMLElement>("[data-note-id]");
          const targetCard = cards ? Array.from(cards).find((el) => el.dataset.noteId === moved.id) : null;
          (targetCard ?? listRef.current?.querySelector<HTMLElement>(".dw-note-card.is-selected"))?.scrollIntoView({
            block: "nearest",
          });
        });
        onNotify(`已移至「${targetLabel}」`);
      }
    },
    [draft, search, flushPendingSave, onMoveNoteToGroup, groupMap, onNotify],
  );

  const handleCreateGroupSubmit = useCallback(async () => {
    const clean = newGroupName.trim();
    if (!clean || groupBusy) {
      if (!clean) setCreatingGroupOpen(false);
      return;
    }
    setGroupBusy(true);
    try {
      const created = await onCreateNoteGroup(clean);
      if (created) {
        setNewGroupName("");
        setCreatingGroupOpen(false);
        setGroupFilter(created.id);
      }
    } finally {
      setGroupBusy(false);
    }
  }, [newGroupName, groupBusy, onCreateNoteGroup]);

  const handleCommitRenameGroup = useCallback(async () => {
    if (!renamingGroupId || groupBusy) return;
    const group = noteGroupsRef.current.find((g) => g.id === renamingGroupId);
    const clean = renamingValue.trim();
    if (!group || !clean || clean === group.name) {
      setRenamingGroupId(null);
      setRenamingValue("");
      return;
    }
    setGroupBusy(true);
    try {
      const updated = await onUpdateNoteGroup(renamingGroupId, clean);
      if (updated) {
        setRenamingGroupId(null);
        setRenamingValue("");
      }
    } finally {
      setGroupBusy(false);
    }
  }, [renamingGroupId, renamingValue, groupBusy, onUpdateNoteGroup]);

  const handleConfirmDeleteGroup = useCallback(async () => {
    if (!deleteTargetGroup || deletingGroup) return;
    setDeletingGroup(true);
    try {
      const targetId = deleteTargetGroup.id;
      const ok = await onDeleteNoteGroup(targetId);
      if (ok) {
        if (groupFilter === targetId) setGroupFilter("all");
        setDraft((prev) => (prev && prev.groupId === targetId ? { ...prev, groupId: "" } : prev));
        if (pendingDraftRef.current?.groupId === targetId) {
          pendingDraftRef.current = { ...pendingDraftRef.current, groupId: "" };
        }
        setDeleteTargetGroup(null);
      }
    } finally {
      setDeletingGroup(false);
    }
  }, [deleteTargetGroup, deletingGroup, onDeleteNoteGroup, groupFilter]);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTargetNote || deleting) return;
    setDeleting(true);
    try {
      if (pendingDraftRef.current?.noteId === deleteTargetNote.id) {
        if (debounceTimerRef.current) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        pendingDraftRef.current = null;
      }
      const ok = await onDeleteNote(deleteTargetNote);
      if (ok) {
        setDeleteTargetNote(null);
      }
    } finally {
      setDeleting(false);
    }
  }, [deleteTargetNote, deleting, onDeleteNote]);

  // Pointer drag: drag note card onto group or ungrouped
  const handleNoteCardPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, note: Note, displayTitle: string) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest("button")) return;
      const startX = e.clientX;
      const startY = e.clientY;
      let started = false;
      let latestTarget: string | null = null;

      const onMove = (ev: PointerEvent) => {
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
          started = true;
          suppressCardClickRef.current = true;
        }
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        const dropEl = hit?.closest<HTMLElement>("[data-note-drop-group]");
        const raw = dropEl?.dataset.noteDropGroup ?? null;
        latestTarget = raw === null ? null : raw === "__ungrouped__" ? "" : raw;
        setDraggingNote({
          noteId: note.id,
          title: displayTitle,
          x: ev.clientX,
          y: ev.clientY,
          targetGroupId: latestTarget,
        });
      };

      const finish = (commit: boolean) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown, true);
        setDraggingNote(null);
        if (started) {
          window.setTimeout(() => {
            suppressCardClickRef.current = false;
          }, 0);
          if (commit && latestTarget !== null) {
            void handleMoveNote(note.id, latestTarget);
          }
        }
      };

      const onUp = () => finish(true);
      const onCancel = () => finish(false);
      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          finish(false);
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown, true);
    },
    [handleMoveNote],
  );

  // Pointer drag: reorder custom note groups
  const handleGroupPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, group: NoteGroup) => {
      if (e.button !== 0 || renamingGroupId === group.id) return;
      if ((e.target as HTMLElement).closest("button, input")) return;
      if (noteGroupsRef.current.length < 2) return;

      const startX = e.clientX;
      const startY = e.clientY;
      let started = false;
      let overId: string | null = null;
      let pos: "before" | "after" = "after";

      const onMove = (ev: PointerEvent) => {
        if (!started) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
          started = true;
          suppressGroupClickRef.current = true;
        }
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        const row = hit?.closest<HTMLElement>("[data-note-group-reorder-id]");
        const targetId = row?.dataset.noteGroupReorderId ?? null;
        if (row && targetId && targetId !== group.id) {
          const rect = row.getBoundingClientRect();
          overId = targetId;
          pos = ev.clientY < rect.top + rect.height / 2 ? "before" : "after";
        } else {
          overId = null;
        }
        setDraggingGroup({
          groupId: group.id,
          name: group.name,
          x: ev.clientX,
          y: ev.clientY,
          overGroupId: overId,
          position: pos,
        });
      };

      const finish = (commit: boolean) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown, true);
        setDraggingGroup(null);
        if (started) {
          window.setTimeout(() => {
            suppressGroupClickRef.current = false;
          }, 0);
          if (commit && overId && overId !== group.id) {
            const currentIds = noteGroupsRef.current.map((g) => g.id).filter((id) => id !== group.id);
            const targetIdx = currentIds.indexOf(overId);
            if (targetIdx >= 0) {
              const insertAt = pos === "before" ? targetIdx : targetIdx + 1;
              currentIds.splice(insertAt, 0, group.id);
              void onReorderNoteGroups(currentIds);
            }
          }
        }
      };

      const onUp = () => finish(true);
      const onCancel = () => finish(false);
      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          finish(false);
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown, true);
    },
    [renamingGroupId, onReorderNoteGroups],
  );

  const handleInsertSnippet = useCallback(
    (kind: MarkdownSnippetKind) => {
      if (!draft) return;
      const ta = textareaRef.current;
      const start = ta?.selectionStart ?? draft.content.length;
      const end = ta?.selectionEnd ?? draft.content.length;
      const applied = applyMarkdownSnippet(draft.content, start, end, kind);
      scheduleDraftSave({ ...draft, content: applied.value });
      window.requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(applied.selectionStart, applied.selectionEnd);
      });
    },
    [draft, scheduleDraftSave],
  );

  const handleSourceKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (!draft) return;
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === "b" || key === "i" || key === "k") {
          e.preventDefault();
          handleInsertSnippet(key === "b" ? "bold" : key === "i" ? "italic" : "link");
          return;
        }
      }

      if (e.key === "Tab") {
        e.preventDefault();
        const indented = indentMarkdownLines(draft.content, start, end, e.shiftKey);
        scheduleDraftSave({ ...draft, content: indented.value });
        window.requestAnimationFrame(() => {
          ta.focus();
          ta.setSelectionRange(indented.selectionStart, indented.selectionEnd);
        });
        return;
      }

      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const continued = continueMarkdownListOnEnter(draft.content, start, end);
        if (continued) {
          e.preventDefault();
          scheduleDraftSave({ ...draft, content: continued.value });
          window.requestAnimationFrame(() => {
            ta.focus();
            ta.setSelectionRange(continued.selectionStart, continued.selectionEnd);
          });
        }
      }
    },
    [draft, handleInsertSnippet, scheduleDraftSave],
  );

  const activeHeadings = useMemo(
    () => (draft ? extractMarkdownHeadings(draft.content) : []),
    [draft?.content],
  );

  const activeStats = useMemo(
    () => (draft ? getNoteContentStats(draft.content) : null),
    [draft?.content],
  );

  const handleJumpToHeading = useCallback(
    (headingIdx: number, lineIndex: number) => {
      setOutlineOpen(false);
      if (viewMode === "wysiwyg") {
        richEditorRef.current?.scrollToHeading(headingIdx);
        return;
      }
      const ta = textareaRef.current;
      if (!ta || !draft) return;
      const lines = draft.content.replace(/\r\n/g, "\n").split("\n");
      let offset = 0;
      for (let i = 0; i < Math.min(lineIndex, lines.length); i += 1) {
        offset += lines[i].length + 1;
      }
      ta.focus();
      ta.setSelectionRange(offset, offset);
    },
    [viewMode, draft],
  );

  const handleCopyMarkdown = useCallback(async () => {
    if (!draft) return;
    setMoreOpen(false);
    const fullText = draft.title.trim()
      ? `# ${draft.title.trim()}\n\n${draft.content}`
      : draft.content;
    const ok = await copyTextToClipboard(fullText);
    if (ok) {
      onNotify("已复制 Markdown 全文");
    } else {
      onNotify("复制失败，请稍后重试", true);
    }
  }, [draft, onNotify]);

  const toggleOutlinePopover = () => {
    if (outlineOpen) {
      setOutlineOpen(false);
      return;
    }
    setMoreOpen(false);
    const rect = outlineBtnRef.current?.getBoundingClientRect();
    if (rect) {
      const w = 236;
      setOutlinePos({
        top: Math.round(rect.bottom + 6),
        left: Math.round(Math.max(12, Math.min(rect.right - w, window.innerWidth - w - 12))),
      });
    }
    setOutlineOpen(true);
  };

  const toggleMoreMenu = () => {
    if (moreOpen) {
      setMoreOpen(false);
      return;
    }
    setOutlineOpen(false);
    const rect = moreBtnRef.current?.getBoundingClientRect();
    if (rect) {
      const w = 164;
      setMorePos({
        top: Math.round(rect.bottom + 6),
        left: Math.round(Math.max(12, Math.min(rect.right - w, window.innerWidth - w - 12))),
      });
    }
    setMoreOpen(true);
  };

  const openMoveMenu = (e: React.MouseEvent<HTMLButtonElement>, note: Note) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const w = 186;
    const h = Math.min(280, (noteGroups.length + 2) * 32 + 24);
    const top =
      window.innerHeight - rect.bottom - 12 >= h
        ? rect.bottom + 4
        : Math.max(12, rect.top - h - 4);
    const left = Math.max(12, Math.min(rect.right - w, window.innerWidth - w - 12));
    setMoveMenuNote({ note, top: Math.round(top), left: Math.round(left) });
  };

  const pinnedNotes = useMemo(() => filteredNotes.filter((n) => n.pinned), [filteredNotes]);
  const regularNotes = useMemo(() => filteredNotes.filter((n) => !n.pinned), [filteredNotes]);
  const hasActiveFilters = Boolean(search.trim()) || effectiveGroupFilter !== "all";

  const currentScopeTitle =
    effectiveGroupFilter === "all"
      ? "全部便签"
      : effectiveGroupFilter === "__ungrouped__"
        ? "未分组"
        : (groupMap.get(effectiveGroupFilter)?.name ?? "全部便签");

  const renderNoteCard = (note: Note) => {
    const isSelected = activeNote?.id === note.id;
    const liveTitle =
      isSelected && draft
        ? getNoteDisplayTitle({ title: draft.title, content: draft.content })
        : getNoteDisplayTitle(note);
    const liveContent = isSelected && draft ? draft.content : note.content;
    const explicitTitle = isSelected && draft ? draft.title : note.title;
    const rest = explicitTitle.trim() ? liveContent : liveContent.trimStart().split("\n").slice(1).join("\n");
    const liveExcerpt = getNoteExcerpt(rest);
    const liveGroupId = isSelected && draft ? draft.groupId : (note.groupId ?? "");
    const liveLinkedDate = isSelected && draft ? draft.linkedDate : note.linkedDate;
    const livePinned = isSelected && draft ? draft.pinned : note.pinned;
    const group = groupMap.get(liveGroupId);
    const stats = getNoteContentStats(liveContent);
    const updated = formatRelativeTimestamp(note.updatedAt, todayDate);
    const updatedLabel = updated.startsWith("今天 ") ? updated.slice(3) : updated.split(" ")[0];
    const isBeingDragged = draggingNote?.noteId === note.id;

    return (
      <div
        key={note.id}
        data-note-id={note.id}
        role="button"
        tabIndex={0}
        className={`dw-note-card${isSelected ? " is-selected" : ""}${isBeingDragged ? " is-dragging" : ""}`}
        onPointerDown={(e) => handleNoteCardPointerDown(e, note, liveTitle)}
        onClick={() => {
          if (suppressCardClickRef.current) return;
          void handleSelectNote(note.id);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            void handleSelectNote(note.id);
          }
        }}
      >
        <div className="dw-note-card-top">
          <div className="dw-note-card-title">{liveTitle}</div>
          <div className="dw-note-card-top-actions">
            {livePinned && (
              <span className="dw-note-card-pin" title="已置顶" aria-label="已置顶">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M16 3l5 5-2 2-2-1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4-1-2 2-2z" />
                </svg>
              </span>
            )}
            <button
              type="button"
              className="dw-note-card-action"
              title="移动到分组"
              aria-label={`移动「${liveTitle}」到分组`}
              onClick={(e) => openMoveMenu(e, note)}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
              </svg>
            </button>
            <button
              type="button"
              className="dw-note-card-delete"
              title="移入回收站"
              aria-label={`删除便签「${liveTitle}」`}
              onClick={(e) => {
                e.stopPropagation();
                setDeleteTargetNote({
                  ...note,
                  title: isSelected && draft ? draft.title.trim() : note.title,
                  content: liveContent,
                });
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
              </svg>
            </button>
          </div>
        </div>
        {(rest.trim() || explicitTitle.trim()) && (
          <div className={`dw-note-card-excerpt${liveExcerpt === "暂无内容" ? " is-empty" : ""}`}>
            {liveExcerpt}
          </div>
        )}
        <div className="dw-note-card-meta">
          <span className="dw-note-card-badges">
            {effectiveGroupFilter === "all" && group && (
              <span className="dw-note-group-inline">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
                </svg>
                <span>{group.name}</span>
              </span>
            )}
            {liveLinkedDate && liveLinkedDate !== todayDateStr(new Date(note.updatedAt)) && (
              <span title="关联日期">{formatDateShortCn(liveLinkedDate)}</span>
            )}
            {stats.tasksTotal > 0 && (
              <span className="dw-note-card-tasks tabular-nums">
                {stats.tasksDone}/{stats.tasksTotal}
              </span>
            )}
          </span>
          <span className="tabular-nums">{updatedLabel}</span>
        </div>
      </div>
    );
  };

  return (
    <main ref={viewRef} className="dw-notes-view" aria-label="便签">
      {/* Pane 1: Independent Note Groups (Single-level Notebooks) */}
      <aside className="dw-notes-groups-rail" aria-label="便签分组">
        <div className="dw-notes-groups-head">
          <h2 className="dw-notes-groups-heading dw-module-title">便签</h2>
        </div>

        <div className="dw-notes-groups-scroll win-scroll">
          <button
            type="button"
            className={`dw-notes-group-item${effectiveGroupFilter === "all" ? " is-active" : ""}`}
            onClick={() => setGroupFilter("all")}
          >
            <span className="dw-notes-group-item-main">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 4h9l5 5v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M14 4v5h5" />
              </svg>
              <span className="dw-notes-group-item-name">全部便签</span>
            </span>
            <span className="dw-notes-group-item-count tabular-nums">{notes.length}</span>
          </button>

          <button
            type="button"
            data-note-drop-group="__ungrouped__"
            className={`dw-notes-group-item${effectiveGroupFilter === "__ungrouped__" ? " is-active" : ""}${
              draggingNote?.targetGroupId === "" ? " is-drop-target" : ""
            }`}
            onClick={() => setGroupFilter("__ungrouped__")}
          >
            <span className="dw-notes-group-item-main">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="M3 10h18" />
              </svg>
              <span className="dw-notes-group-item-name">未分组</span>
            </span>
            <span className="dw-notes-group-item-count tabular-nums">{ungroupedCount}</span>
          </button>

          <div className="dw-notes-groups-divider" aria-hidden="true" />

          <div className="dw-notes-groups-section-label">
            <span title="可以拖动分组调整顺序">我的分组</span>
            <button
              type="button"
              className="dw-notes-group-add-btn"
              title="新建分组"
              aria-label="新建分组"
              onClick={() => {
                setCreatingGroupOpen(true);
                setNewGroupName("");
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                <path strokeLinecap="round" d="M12 5v14M5 12h14" />
              </svg>
            </button>
          </div>

          {creatingGroupOpen && (
            <form
              className="dw-notes-group-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                void handleCreateGroupSubmit();
              }}
            >
              <input
                ref={newGroupInputRef}
                type="text"
                className="dw-notes-group-inline-input"
                value={newGroupName}
                maxLength={32}
                disabled={groupBusy}
                onChange={(e) => setNewGroupName(e.target.value)}
                onBlur={() => {
                  if (!newGroupName.trim()) setCreatingGroupOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setCreatingGroupOpen(false);
                    setNewGroupName("");
                  }
                }}
                placeholder="输入分组名，回车新建"
                aria-label="新分组名称"
              />
            </form>
          )}

          {noteGroups.length === 0 && !creatingGroupOpen ? (
            <div className="dw-notes-groups-empty">
              <span>暂无分组</span>
              <button
                type="button"
                className="dw-notes-groups-empty-btn"
                onClick={() => setCreatingGroupOpen(true)}
              >
                + 新建分组
              </button>
            </div>
          ) : (
            <div className="dw-notes-custom-groups">
              {noteGroups.map((g) => {
                const isActive = effectiveGroupFilter === g.id;
                const isRenaming = renamingGroupId === g.id;
                const isDropNote = draggingNote?.targetGroupId === g.id;
                const isReorderSource = draggingGroup?.groupId === g.id;
                const isReorderBefore =
                  draggingGroup?.overGroupId === g.id && draggingGroup.position === "before";
                const isReorderAfter =
                  draggingGroup?.overGroupId === g.id && draggingGroup.position === "after";
                const count = groupCounts.get(g.id) ?? 0;

                return (
                  <div
                    key={g.id}
                    data-note-drop-group={g.id}
                    data-note-group-reorder-id={g.id}
                    className={`dw-notes-group-row${isActive ? " is-active" : ""}${
                      isDropNote ? " is-drop-target" : ""
                    }${isReorderSource ? " is-reordering" : ""}${
                      isReorderBefore ? " is-drop-before" : ""
                    }${isReorderAfter ? " is-drop-after" : ""}`}
                    onPointerDown={(e) => handleGroupPointerDown(e, g)}
                    onClick={() => {
                      if (suppressGroupClickRef.current || isRenaming) return;
                      setGroupFilter(g.id);
                    }}
                  >
                    {isRenaming ? (
                      <form
                        className="dw-notes-group-rename-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleCommitRenameGroup();
                        }}
                      >
                        <input
                          ref={renameGroupInputRef}
                          type="text"
                          className="dw-notes-group-inline-input"
                          value={renamingValue}
                          maxLength={32}
                          disabled={groupBusy}
                          onChange={(e) => setRenamingValue(e.target.value)}
                          onBlur={() => void handleCommitRenameGroup()}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setRenamingGroupId(null);
                              setRenamingValue("");
                            }
                          }}
                          aria-label="重命名分组"
                        />
                      </form>
                    ) : (
                      <>
                        <span className="dw-notes-group-item-main">
                          <svg className="dw-notes-group-folder-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
                          </svg>
                          <span className="dw-notes-group-item-name" title={g.name}>
                            {g.name}
                          </span>
                        </span>
                        <span className="dw-notes-group-row-right">
                          <span className="dw-notes-group-item-count tabular-nums">{count}</span>
                          <span className="dw-notes-group-row-actions">
                            <button
                              type="button"
                              className="dw-notes-group-mini-btn"
                              title="重命名分组"
                              aria-label={`重命名分组「${g.name}」`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenamingGroupId(g.id);
                                setRenamingValue(g.name);
                              }}
                            >
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                              </svg>
                            </button>
                            <button
                              type="button"
                              className="dw-notes-group-mini-btn is-danger"
                              title="删除分组"
                              aria-label={`删除分组「${g.name}」`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteTargetGroup(g);
                              }}
                            >
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
                              </svg>
                            </button>
                          </span>
                        </span>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Pane 2: Note List & Search */}
      <section className="dw-notes-sidebar" aria-label="便签列表">
        <div className="dw-notes-sidebar-head">
          <div className="dw-notes-head-row">
            <div className="dw-notes-title-wrap">
              <h2 className="dw-notes-title" title={currentScopeTitle}>
                {currentScopeTitle}
              </h2>
              <span className="dw-notes-count-pill tabular-nums">{filteredNotes.length}</span>
            </div>
            <button
              type="button"
              className="dw-btn-primary dw-btn-sm"
              disabled={creating}
              onClick={() => void handleCreate()}
            >
              + 新建
            </button>
          </div>

          <div className="dw-notes-filter-row">
            <div className="dw-notes-search-wrap">
              <span className="dw-notes-search-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
                </svg>
              </span>
              <input
                type="text"
                className="dw-notes-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  effectiveGroupFilter === "all"
                    ? "搜索全部便签…"
                    : `在「${currentScopeTitle}」中搜索…`
                }
                aria-label="搜索便签"
              />
              {search && (
                <button
                  type="button"
                  className="dw-notes-search-clear"
                  aria-label="清空搜索"
                  onClick={() => setSearch("")}
                >
                  ×
                </button>
              )}
            </div>
          </div>
        </div>

        <div ref={listRef} className="dw-notes-list win-scroll">
          {filteredNotes.length === 0 ? (
            <div className="dw-notes-list-empty">
              <span>
                {notes.length === 0
                  ? "还没有便签，点击「+ 新建」开始记录"
                  : search.trim()
                    ? `在「${currentScopeTitle}」中没有找到匹配的便签`
                    : `「${currentScopeTitle}」下还没有便签`}
              </span>
              {hasActiveFilters && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
                  {search.trim() && effectiveGroupFilter !== "all" && (
                    <button
                      type="button"
                      className="dw-btn-ghost dw-btn-sm"
                      onClick={() => setGroupFilter("all")}
                    >
                      在全部便签中搜索
                    </button>
                  )}
                  <button
                    type="button"
                    className="dw-btn-ghost dw-btn-sm"
                    onClick={() => {
                      setSearch("");
                      setGroupFilter("all");
                    }}
                  >
                    查看全部
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {pinnedNotes.length > 0 && (
                <>
                  <div className="dw-notes-group-label">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M16 3l5 5-2 2-2-1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4-1-2 2-2z" />
                    </svg>
                    <span>置顶</span>
                    <span className="tabular-nums">({pinnedNotes.length})</span>
                  </div>
                  {pinnedNotes.map(renderNoteCard)}
                </>
              )}
              {regularNotes.length > 0 && (
                <>
                  {pinnedNotes.length > 0 && (
                    <div className="dw-notes-group-label">
                      <span>最近更新</span>
                      <span className="tabular-nums">({regularNotes.length})</span>
                    </div>
                  )}
                  {regularNotes.map(renderNoteCard)}
                </>
              )}
            </>
          )}
        </div>
      </section>

      {/* Pane 3: Document Editor Canvas */}
      <section className="dw-notes-canvas" aria-label="便签编辑区">
        {!activeNote || !draft ? (
          <div className="dw-notes-empty-canvas">
            <div className="dw-notes-empty-icon" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path strokeLinecap="round" strokeLinejoin="round" d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M14 2v6h6M8 13h8M8 17h5" />
              </svg>
            </div>
            <div className="dw-notes-empty-title">记下这一刻的想法</div>
            <div className="dw-notes-empty-desc">
              支持纯文本与 Markdown，标题可选、自动保存，可拖拽或一键归入分组。
            </div>
            <button
              type="button"
              className="dw-btn-primary"
              disabled={creating}
              onClick={() => void handleCreate()}
            >
              + 新建便签
            </button>
          </div>
        ) : (
          <>
            <div className="dw-notes-topbar">
              <div className="dw-notes-topbar-group">
                <span className="dw-notes-save-state" title="编辑内容将自动保存">
                  <span
                    className={`dw-notes-save-dot${
                      saveState === "saving" ? " is-saving" : saveState === "error" ? " is-error" : ""
                    }`}
                  />
                  <span>
                    {saveState === "saving" ? "保存中…" : saveState === "error" ? "保存失败" : "已保存"}
                  </span>
                </span>
                {activeStats && activeStats.chars > 0 && (
                  <span className="dw-notes-stat-pill tabular-nums" title={`共 ${activeStats.lines} 行`}>
                    {activeStats.chars} 字
                  </span>
                )}
              </div>

              <div className="dw-notes-topbar-group">
                <button
                  ref={outlineBtnRef}
                  type="button"
                  className={`dw-notes-icon-action${outlineOpen ? " is-active" : ""}`}
                  title="文档大纲"
                  aria-label="文档大纲"
                  aria-expanded={outlineOpen}
                  onClick={toggleOutlinePopover}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" d="M4 6h16M4 12h11M4 18h14" />
                  </svg>
                  <span>大纲</span>
                  {activeHeadings.length > 0 && (
                    <span className="dw-notes-mini-count tabular-nums">{activeHeadings.length}</span>
                  )}
                </button>

                <div className="dw-notes-seg" role="group" aria-label="编辑模式">
                  {(
                    [
                      ["wysiwyg", "编辑"],
                      ["source", "源码"],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      className={`dw-notes-seg-btn${viewMode === m ? " is-active" : ""}`}
                      onClick={() => setViewMode(m)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className={`dw-notes-icon-action${draft.pinned ? " is-pinned" : ""}`}
                  title={draft.pinned ? "取消置顶" : "置顶便签"}
                  aria-label={draft.pinned ? "取消置顶" : "置顶便签"}
                  aria-pressed={draft.pinned}
                  onClick={() => scheduleDraftSave({ ...draft, pinned: !draft.pinned }, true)}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill={draft.pinned ? "currentColor" : "none"}
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16 3l5 5-2 2-2-1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4-1-2 2-2z" />
                  </svg>
                </button>

                <button
                  type="button"
                  className="dw-notes-icon-action"
                  onClick={async () => {
                    await flushPendingSave();
                    onConvertToTask({
                      ...activeNote,
                      title: draft.title.trim(),
                      content: draft.content,
                      tagId: draft.tagId,
                      groupId: draft.groupId,
                      pinned: draft.pinned,
                      linkedDate: draft.linkedDate,
                    });
                  }}
                >
                  转为任务
                </button>

                <button
                  ref={moreBtnRef}
                  type="button"
                  className={`dw-notes-icon-action${moreOpen ? " is-active" : ""}`}
                  title="更多操作"
                  aria-label="更多操作"
                  aria-expanded={moreOpen}
                  onClick={toggleMoreMenu}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="5" cy="12" r="1.8" />
                    <circle cx="12" cy="12" r="1.8" />
                    <circle cx="19" cy="12" r="1.8" />
                  </svg>
                </button>
              </div>
            </div>

            <div className="dw-notes-body win-scroll">
              <div className="dw-notes-doc">
                <input
                  ref={titleInputRef}
                  type="text"
                  className="dw-notes-title-input"
                  value={draft.title}
                  onChange={(e) => scheduleDraftSave({ ...draft, title: e.target.value })}
                  onBlur={() => void flushPendingSave()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (viewMode === "wysiwyg") {
                        richEditorRef.current?.focusStart();
                      } else {
                        textareaRef.current?.focus();
                      }
                    }
                  }}
                  placeholder="添加标题"
                  aria-label="便签标题"
                />

                <div className="dw-notes-meta-bar">
                  <NoteGroupPicker
                    groups={noteGroups}
                    value={groupMap.has(draft.groupId) ? draft.groupId : ""}
                    groupCounts={groupCounts}
                    ungroupedCount={ungroupedCount}
                    onChange={(groupId) => {
                      scheduleDraftSave({ ...draft, groupId }, true);
                      if (effectiveGroupFilter !== "all") {
                        setGroupFilter(groupId || "__ungrouped__");
                      }
                    }}
                    onCreateGroup={onCreateNoteGroup}
                  />

                  <span className="dw-notes-meta-sep" aria-hidden="true" />

                  <div className="dw-notes-date-inline">
                    <FluentDatePicker
                      ariaLabel="关联日期"
                      showTodayLabel
                      todayDate={todayDate}
                      value={draft.linkedDate}
                      placeholder="关联日期"
                      clearable
                      clearLabel="清除关联日期"
                      onChange={(val) => scheduleDraftSave({ ...draft, linkedDate: val }, true)}
                    />
                  </div>

                  {activeStats && activeStats.tasksTotal > 0 && (
                    <>
                      <span className="dw-notes-meta-sep" aria-hidden="true" />
                      <span className="dw-notes-meta-info tabular-nums">
                        <span
                          className="progress"
                          aria-hidden="true"
                          style={{ "--done": `${(100 * activeStats.tasksDone) / activeStats.tasksTotal}%` } as CSSProperties}
                        />
                        清单 {activeStats.tasksDone}/{activeStats.tasksTotal}
                      </span>
                    </>
                  )}

                  <span className="dw-notes-meta-updated tabular-nums">
                    {formatRelativeTimestamp(activeNote.updatedAt, todayDate)} 更新
                  </span>
                </div>

                {viewMode === "wysiwyg" ? (
                  <RichMarkdownEditor
                    ref={richEditorRef}
                    noteId={draft.noteId}
                    value={draft.content}
                    onChange={(nextMd) => scheduleDraftSave({ ...draft, content: nextMd })}
                    onBlur={() => void flushPendingSave()}
                    onNotify={onNotify}
                  />
                ) : (
                  <div className="dw-notes-source-shell">
                    <div className="dw-md-expand-toolbar-row">
                      <div className="dw-md-toolbar" role="toolbar" aria-label="Markdown 源码格式">
                        {SOURCE_SNIPPET_BUTTONS.map((btn) => (
                          <button
                            key={btn.kind}
                            type="button"
                            className="dw-md-tool-btn"
                            title={btn.title}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleInsertSnippet(btn.kind)}
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>
                      <span className="dw-md-field-hint">Tab 缩进 · Enter 续行</span>
                    </div>
                    <textarea
                      ref={textareaRef}
                      className="dw-notes-textarea win-scroll"
                      value={draft.content}
                      onChange={(e) => scheduleDraftSave({ ...draft, content: e.target.value })}
                      onKeyDown={handleSourceKeyDown}
                      onBlur={() => void flushPendingSave()}
                      placeholder="输入 Markdown 源码…"
                      aria-label="Markdown 源码编辑器"
                    />
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </section>

      {/* Quick Move Note to Group Popover */}
      {moveMenuNote &&
        createPortal(
          <div
            ref={moveMenuRef}
            className="dw-notes-popover dw-notes-move-menu win-scroll"
            style={{ top: `${moveMenuNote.top}px`, left: `${moveMenuNote.left}px` }}
            role="menu"
            aria-label="移动到分组"
          >
            <div className="dw-notes-pop-title">移动到分组</div>
            <button
              type="button"
              role="menuitem"
              className={`dw-notes-menu-item${!(moveMenuNote.note.groupId ?? "") ? " is-selected" : ""}`}
              onClick={() => {
                const id = moveMenuNote.note.id;
                setMoveMenuNote(null);
                void handleMoveNote(id, "");
              }}
            >
              <span>未分组</span>
            </button>
            {noteGroups.map((g) => (
              <button
                key={g.id}
                type="button"
                role="menuitem"
                className={`dw-notes-menu-item${moveMenuNote.note.groupId === g.id ? " is-selected" : ""}`}
                onClick={() => {
                  const id = moveMenuNote.note.id;
                  setMoveMenuNote(null);
                  void handleMoveNote(id, g.id);
                }}
              >
                <span className="dw-notes-move-item-name">{g.name}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}

      {/* Drag Ghosts */}
      {draggingNote &&
        createPortal(
          <div
            className="dw-notes-drag-ghost"
            style={{ top: `${draggingNote.y + 12}px`, left: `${draggingNote.x + 12}px` }}
            aria-hidden="true"
          >
            <span>{draggingNote.title}</span>
            {draggingNote.targetGroupId !== null && (
              <span className="dw-notes-drag-ghost-target">
                → {draggingNote.targetGroupId ? (groupMap.get(draggingNote.targetGroupId)?.name ?? "分组") : "未分组"}
              </span>
            )}
          </div>,
          document.body,
        )}

      {draggingGroup &&
        createPortal(
          <div
            className="dw-notes-drag-ghost"
            style={{ top: `${draggingGroup.y + 12}px`, left: `${draggingGroup.x + 12}px` }}
            aria-hidden="true"
          >
            <span>调整顺序：{draggingGroup.name}</span>
          </div>,
          document.body,
        )}

      {outlineOpen &&
        createPortal(
          <div
            ref={outlinePopRef}
            className="dw-notes-popover dw-notes-outline-pop win-scroll"
            style={{ top: `${outlinePos.top}px`, left: `${outlinePos.left}px` }}
            role="dialog"
            aria-label="文档大纲"
          >
            <div className="dw-notes-pop-title">文档大纲</div>
            {activeHeadings.length === 0 ? (
              <div className="dw-notes-pop-empty">暂无标题，使用 # / ## 创建章节结构</div>
            ) : (
              <div className="dw-notes-outline-list">
                {activeHeadings.map((h) => (
                  <button
                    key={`${h.index}-${h.lineIndex}`}
                    type="button"
                    className={`dw-notes-outline-item is-l${h.level}`}
                    onClick={() => handleJumpToHeading(h.index, h.lineIndex)}
                  >
                    <span className="dw-notes-outline-lvl">H{h.level}</span>
                    <span className="dw-notes-outline-text">{h.text}</span>
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body,
        )}

      {moreOpen &&
        createPortal(
          <div
            ref={moreMenuRef}
            className="dw-notes-popover dw-notes-more-menu"
            style={{ top: `${morePos.top}px`, left: `${morePos.left}px` }}
            role="menu"
            aria-label="更多操作"
          >
            <button
              type="button"
              role="menuitem"
              className="dw-notes-menu-item"
              onClick={() => void handleCopyMarkdown()}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
              </svg>
              <span>复制 Markdown</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="dw-notes-menu-item is-danger"
              onClick={() => {
                setMoreOpen(false);
                if (activeNote) {
                  setDeleteTargetNote({
                    ...activeNote,
                    title: draft ? draft.title.trim() : activeNote.title,
                    content: draft ? draft.content : activeNote.content,
                  });
                }
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
              </svg>
              <span>移入回收站</span>
            </button>
          </div>,
          document.body,
        )}

      <dialog
        ref={deleteDialogRef}
        className="dw-modal"
        aria-labelledby="dw-note-delete-title"
        aria-describedby="dw-note-delete-desc"
        onKeyDown={(e) => {
          if (e.key === "Escape") e.stopPropagation();
        }}
        onCancel={(e) => {
          if (deleting) e.preventDefault();
          else setDeleteTargetNote(null);
        }}
        onClose={() => setDeleteTargetNote(null)}
      >
        <div className="dw-modal-header">
          <span className="dw-modal-title" id="dw-note-delete-title">
            移入回收站
          </span>
        </div>
        <div className="dw-modal-form">
          <p id="dw-note-delete-desc" style={{ margin: 0, overflowWrap: "anywhere" }}>
            将「{deleteTargetNote ? getNoteDisplayTitle(deleteTargetNote) : ""}」移入回收站？30 天内可在回收站恢复。
          </p>
          <div className="dw-modal-footer">
            <button
              type="button"
              className="dw-btn-ghost"
              disabled={deleting}
              onClick={() => setDeleteTargetNote(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="dw-btn-danger-outline"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? "移入中…" : "移入回收站"}
            </button>
          </div>
        </div>
      </dialog>

      <dialog
        ref={deleteGroupDialogRef}
        className="dw-modal"
        aria-labelledby="dw-note-group-delete-title"
        aria-describedby="dw-note-group-delete-desc"
        onKeyDown={(e) => {
          if (e.key === "Escape") e.stopPropagation();
        }}
        onCancel={(e) => {
          if (deletingGroup) e.preventDefault();
          else setDeleteTargetGroup(null);
        }}
        onClose={() => setDeleteTargetGroup(null)}
      >
        <div className="dw-modal-header">
          <span className="dw-modal-title" id="dw-note-group-delete-title">
            删除分组
          </span>
        </div>
        <div className="dw-modal-form">
          <p id="dw-note-group-delete-desc" style={{ margin: 0, overflowWrap: "anywhere" }}>
            删除分组「{deleteTargetGroup?.name ?? ""}」？该分组中的{" "}
            {deleteTargetGroup ? (groupCounts.get(deleteTargetGroup.id) ?? 0) : 0} 条便签将保留并自动移至「未分组」。
          </p>
          <div className="dw-modal-footer">
            <button
              type="button"
              className="dw-btn-ghost"
              disabled={deletingGroup}
              onClick={() => setDeleteTargetGroup(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="dw-btn-danger-outline"
              disabled={deletingGroup}
              onClick={() => void handleConfirmDeleteGroup()}
            >
              {deletingGroup ? "删除中…" : "删除分组"}
            </button>
          </div>
        </div>
      </dialog>
    </main>
  );
}
