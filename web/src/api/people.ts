import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { itemKeys } from "./items";
import type { components } from "./schema";

export type ItemPersonRole = components["schemas"]["ItemPersonRole"];
export type ItemPersonLink = components["schemas"]["ItemPersonLink"];
export type Person = components["schemas"]["Person"];
export type PersonListResponse = components["schemas"]["PersonListResponse"];
export type CreatePersonRequest = components["schemas"]["CreatePersonRequest"];
export type UpdatePersonRequest = components["schemas"]["UpdatePersonRequest"];
export type MergePersonRequest = components["schemas"]["MergePersonRequest"];
export type PersonSummaryResponse = components["schemas"]["PersonSummaryResponse"];
export type SetItemPeopleRequest = components["schemas"]["SetItemPeopleRequest"];
export type ItemPeopleResponse = components["schemas"]["ItemPeopleResponse"];

export const PERSON_ROLE_LABELS: Record<ItemPersonRole, string> = {
  waiting_for: "我在等对方",
  promised_to: "我承诺给对方",
  participant: "共同参与",
  assignee: "负责人",
};

export const peopleKeys = {
  all: ["people"] as const,
  list: () => [...peopleKeys.all, "list"] as const,
  summary: (personId: string) => [...peopleKeys.all, "summary", personId] as const,
};

export function usePeopleQuery(enabled = true) {
  return useQuery({
    queryKey: peopleKeys.list(),
    queryFn: async () => {
      const res = await apiRequest<PersonListResponse>("/people");
      return res.people;
    },
    enabled,
  });
}

export function usePersonSummaryQuery(personId: string | null) {
  return useQuery({
    queryKey: peopleKeys.summary(personId ?? ""),
    queryFn: () => apiRequest<PersonSummaryResponse>(`/people/${personId}/summary`),
    enabled: Boolean(personId),
  });
}

export function useCreatePersonMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreatePersonRequest) =>
      apiRequest<Person>("/people", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: peopleKeys.all });
    },
  });
}

export function useUpdatePersonMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ personId, payload }: { personId: string; payload: UpdatePersonRequest }) =>
      apiRequest<Person>(`/people/${personId}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: peopleKeys.all });
    },
  });
}

export function useDeletePersonMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (personId: string) =>
      apiRequest<void>(`/people/${personId}`, { method: "DELETE" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: peopleKeys.all });
      void queryClient.invalidateQueries({ queryKey: itemKeys.details() });
    },
  });
}

export function useMergePersonMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ targetId, sourceId }: { targetId: string; sourceId: string }) =>
      apiRequest<Person>(`/people/${targetId}/merge`, {
        method: "POST",
        body: JSON.stringify({ source_person_id: sourceId } satisfies MergePersonRequest),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: peopleKeys.all });
      void queryClient.invalidateQueries({ queryKey: itemKeys.details() });
    },
  });
}

export function useSetItemPeopleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, links }: { itemId: string; links: SetItemPeopleRequest["links"] }) =>
      apiRequest<ItemPeopleResponse>(`/items/${itemId}/people`, {
        method: "PUT",
        body: JSON.stringify({ links } satisfies SetItemPeopleRequest),
      }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: itemKeys.detail(vars.itemId) });
      void queryClient.invalidateQueries({ queryKey: peopleKeys.all });
    },
  });
}
