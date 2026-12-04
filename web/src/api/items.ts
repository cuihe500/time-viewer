import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SpaceScope } from "@/stores/appStore";
import { apiRequest } from "./client";
import type { components } from "./schema";

export type Item = components["schemas"]["Item"];
export type ItemDetail = components["schemas"]["ItemDetail"];
export type ItemComment = components["schemas"]["ItemComment"];
export type ItemType = components["schemas"]["ItemType"];
export type ItemStatus = components["schemas"]["ItemStatus"];
export type TimePrecision = components["schemas"]["TimePrecision"];
export type ItemAIMeta = components["schemas"]["ItemAIMeta"];
export type ItemListResponse = components["schemas"]["ItemListResponse"];
export type CreateItemRequest = components["schemas"]["CreateItemRequest"];
export type UpdateItemRequest = components["schemas"]["UpdateItemRequest"];
export type BatchItemsRequest = components["schemas"]["BatchItemsRequest"];
export type BatchItemsPatch = components["schemas"]["BatchItemsPatch"];
export type BatchItemsResponse = components["schemas"]["BatchItemsResponse"];
export type CreateItemCommentRequest = components["schemas"]["CreateItemCommentRequest"];
export type DependencyRelation = components["schemas"]["DependencyRelation"];
export type ItemDependency = components["schemas"]["ItemDependency"];
export type DependencyListResponse = components["schemas"]["DependencyListResponse"];
export type CreateDependencyRequest = components["schemas"]["CreateDependencyRequest"];
export type RescheduleItemRequest = components["schemas"]["RescheduleItemRequest"];
export type CascadeItemChange = components["schemas"]["CascadeItemChange"];
export type RescheduleItemResponse = components["schemas"]["RescheduleItemResponse"];

export interface ItemsQueryParams {
  scope?: "all" | "personal" | "shared";
  project_id?: string;
  type?: ItemType[];
  status?: ItemStatus[];
  priority?: number;
  assignee_id?: string;
  time_precision?: TimePrecision;
  starred?: boolean;
  tag?: string;
  q?: string;
  include_subtasks?: boolean;
  sort_by?: "due_at" | "start_at" | "priority" | "updated_at" | "created_at";
  sort_order?: "asc" | "desc";
}

export function scopeToQueryParams(scope: SpaceScope): Pick<ItemsQueryParams, "scope" | "project_id"> {
  if (scope.kind === "all") {
    return { scope: "all" };
  }
  return {
    scope: scope.kind,
    ...(scope.projectId ? { project_id: scope.projectId } : {}),
  };
}

export const itemKeys = {
  all: ["items"] as const,
  lists: () => [...itemKeys.all, "list"] as const,
  list: (params: ItemsQueryParams) => [...itemKeys.lists(), params] as const,
  details: () => [...itemKeys.all, "detail"] as const,
  detail: (itemId: string) => [...itemKeys.details(), itemId] as const,
  dependencies: (params?: { scope?: string; project_id?: string }) =>
    ["dependencies", params ?? {}] as const,
};

function buildItemsQueryString(params: ItemsQueryParams): string {
  const qs = new URLSearchParams();
  if (params.scope) qs.set("scope", params.scope);
  if (params.project_id) qs.set("project_id", params.project_id);
  if (params.type && params.type.length > 0) qs.set("type", params.type.join(","));
  if (params.status && params.status.length > 0) qs.set("status", params.status.join(","));
  if (params.priority !== undefined) qs.set("priority", String(params.priority));
  if (params.assignee_id) qs.set("assignee_id", params.assignee_id);
  if (params.time_precision) qs.set("time_precision", params.time_precision);
  if (params.starred !== undefined) qs.set("starred", String(params.starred));
  if (params.tag) qs.set("tag", params.tag);
  if (params.q && params.q.trim()) qs.set("q", params.q.trim());
  if (params.include_subtasks) qs.set("include_subtasks", "true");
  if (params.sort_by) qs.set("sort_by", params.sort_by);
  if (params.sort_order) qs.set("sort_order", params.sort_order);
  const str = qs.toString();
  return str ? `?${str}` : "";
}

export function useItemsQuery(params: ItemsQueryParams, enabled = true) {
  return useQuery({
    queryKey: itemKeys.list(params),
    queryFn: async () => {
      const res = await apiRequest<ItemListResponse>(`/items${buildItemsQueryString(params)}`);
      return res.items;
    },
    enabled,
  });
}

export function useItemDetailQuery(itemId: string | null) {
  return useQuery({
    queryKey: itemKeys.detail(itemId ?? ""),
    queryFn: () => apiRequest<ItemDetail>(`/items/${itemId}`),
    enabled: Boolean(itemId),
  });
}

export function useCreateItemMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateItemRequest) =>
      apiRequest<Item>("/items", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: itemKeys.lists() });
      if (created.parent_id) {
        void queryClient.invalidateQueries({ queryKey: itemKeys.detail(created.parent_id) });
      }
    },
  });
}

function applyOptimisticPatchToItem(item: Item, patch: UpdateItemRequest): Item {
  const nextStatus = patch.status ?? item.status;
  let nextCompletedAt = item.completed_at;
  let nextProgress = patch.progress ?? item.progress;
  if (patch.status === "done" && item.status !== "done") {
    nextCompletedAt = new Date().toISOString();
    if (patch.progress === undefined) nextProgress = 100;
  } else if (patch.status && patch.status !== "done" && item.status === "done") {
    nextCompletedAt = null;
    if (patch.progress === undefined && item.progress === 100) nextProgress = 0;
  }

  return {
    ...item,
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.type !== undefined ? { type: patch.type } : {}),
    status: nextStatus,
    completed_at: nextCompletedAt,
    progress: nextProgress,
    ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
    ...(patch.is_starred !== undefined ? { is_starred: patch.is_starred } : {}),
    ...(patch.time_precision !== undefined ? { time_precision: patch.time_precision } : {}),
    ...(patch.fuzzy_time_label !== undefined ? { fuzzy_time_label: patch.fuzzy_time_label } : {}),
    ...(patch.start_at !== undefined ? { start_at: patch.start_at } : {}),
    ...(patch.due_at !== undefined ? { due_at: patch.due_at } : {}),
    ...(patch.waiting_for !== undefined ? { waiting_for: patch.waiting_for } : {}),
    ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
    ...(patch.ai_meta !== undefined ? { ai_meta: patch.ai_meta } : {}),
  };
}

export function useUpdateItemMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, payload }: { itemId: string; payload: UpdateItemRequest }) =>
      apiRequest<Item>(`/items/${itemId}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    onMutate: async ({ itemId, payload }) => {
      await queryClient.cancelQueries({ queryKey: itemKeys.all });

      const prevLists = queryClient.getQueriesData<Item[]>({ queryKey: itemKeys.lists() });
      const prevDetails = queryClient.getQueriesData<ItemDetail>({ queryKey: itemKeys.details() });

      queryClient.setQueriesData<Item[]>({ queryKey: itemKeys.lists() }, (old) =>
        old ? old.map((entry) => (entry.id === itemId ? applyOptimisticPatchToItem(entry, payload) : entry)) : old,
      );

      queryClient.setQueriesData<ItemDetail>({ queryKey: itemKeys.details() }, (old) => {
        if (!old) return old;
        if (old.id === itemId) {
          return { ...old, ...applyOptimisticPatchToItem(old, payload) };
        }
        const hasSubtask = old.subtasks.some((s) => s.id === itemId);
        if (!hasSubtask) return old;
        const nextSubtasks = old.subtasks.map((s) =>
          s.id === itemId ? applyOptimisticPatchToItem(s, payload) : s,
        );
        return {
          ...old,
          subtasks: nextSubtasks,
          subtask_total: nextSubtasks.length,
          subtask_done: nextSubtasks.filter((s) => s.status === "done").length,
        };
      });

      return { prevLists, prevDetails };
    },
    onError: (_err, _vars, ctx) => {
      if (!ctx) return;
      for (const [key, data] of ctx.prevLists) {
        queryClient.setQueryData(key, data);
      }
      for (const [key, data] of ctx.prevDetails) {
        queryClient.setQueryData(key, data);
      }
    },
    onSettled: (updated) => {
      void queryClient.invalidateQueries({ queryKey: itemKeys.lists() });
      if (updated) {
        void queryClient.invalidateQueries({ queryKey: itemKeys.detail(updated.id) });
        if (updated.parent_id) {
          void queryClient.invalidateQueries({ queryKey: itemKeys.detail(updated.parent_id) });
        }
      } else {
        void queryClient.invalidateQueries({ queryKey: itemKeys.details() });
      }
    },
  });
}

export function useDeleteItemMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId }: { itemId: string; parentId?: string | null }) =>
      apiRequest<void>(`/items/${itemId}`, { method: "DELETE" }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: itemKeys.lists() });
      queryClient.removeQueries({ queryKey: itemKeys.detail(vars.itemId) });
      if (vars.parentId) {
        void queryClient.invalidateQueries({ queryKey: itemKeys.detail(vars.parentId) });
      }
    },
  });
}

export function useBatchItemsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: BatchItemsRequest) =>
      apiRequest<BatchItemsResponse>("/items/batch", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: itemKeys.all });
    },
  });
}

export function useCreateItemCommentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, content }: { itemId: string; content: string }) =>
      apiRequest<ItemComment>(`/items/${itemId}/comments`, {
        method: "POST",
        body: JSON.stringify({ content } satisfies CreateItemCommentRequest),
      }),
    onSuccess: (_comment, vars) => {
      void queryClient.invalidateQueries({ queryKey: itemKeys.detail(vars.itemId) });
    },
  });
}

export function useDeleteItemCommentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, commentId }: { itemId: string; commentId: string }) =>
      apiRequest<void>(`/items/${itemId}/comments/${commentId}`, { method: "DELETE" }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: itemKeys.detail(vars.itemId) });
    },
  });
}

export function useDependenciesQuery(params: { scope?: "all" | "personal" | "shared"; project_id?: string }, enabled = true) {
  return useQuery({
    queryKey: itemKeys.dependencies(params),
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (params.scope) qs.set("scope", params.scope);
      if (params.project_id) qs.set("project_id", params.project_id);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      const res = await apiRequest<DependencyListResponse>(`/dependencies${suffix}`);
      return res.dependencies;
    },
    enabled,
  });
}

export function useCreateDependencyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateDependencyRequest) =>
      apiRequest<ItemDependency>("/dependencies", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["dependencies"] });
      void queryClient.invalidateQueries({ queryKey: itemKeys.detail(created.from_item_id) });
      void queryClient.invalidateQueries({ queryKey: itemKeys.detail(created.to_item_id) });
    },
  });
}

export function useDeleteDependencyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ dependencyId }: { dependencyId: string }) =>
      apiRequest<void>(`/dependencies/${dependencyId}`, { method: "DELETE" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["dependencies"] });
      void queryClient.invalidateQueries({ queryKey: itemKeys.details() });
    },
  });
}

export function useRescheduleItemMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, payload }: { itemId: string; payload: RescheduleItemRequest }) =>
      apiRequest<RescheduleItemResponse>(`/items/${itemId}/reschedule`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      if (!res.dry_run) {
        void queryClient.invalidateQueries({ queryKey: itemKeys.all });
      }
    },
  });
}
