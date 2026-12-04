import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { itemKeys } from "./items";
import { reminderKeys } from "./reminders";
import type { components } from "./schema";

export type RRulePreviewRequest = components["schemas"]["RRulePreviewRequest"];
export type RRulePreviewResponse = components["schemas"]["RRulePreviewResponse"];
export type CompleteOccurrenceResponse = components["schemas"]["CompleteOccurrenceResponse"];
export type CreateICalTokenRequest = components["schemas"]["CreateICalTokenRequest"];
export type ICalToken = components["schemas"]["ICalToken"];
export type ICalTokenListResponse = components["schemas"]["ICalTokenListResponse"];
export type DailyBriefSettings = components["schemas"]["DailyBriefSettings"];
export type UpdateDailyBriefSettingsRequest = components["schemas"]["UpdateDailyBriefSettingsRequest"];
export type DailyBriefPreviewRequest = components["schemas"]["DailyBriefPreviewRequest"];
export type DailyBriefPreviewResponse = components["schemas"]["DailyBriefPreviewResponse"];
export type DailyBriefSendTestResponse = components["schemas"]["DailyBriefSendTestResponse"];
export type ReviewSummaryResponse = components["schemas"]["ReviewSummaryResponse"];
export type ReviewAIInsightResponse = components["schemas"]["ReviewAIInsightResponse"];

export const phase3Keys = {
  icalTokens: ["ical", "tokens"] as const,
  briefSettings: ["brief", "settings"] as const,
  reviewSummary: (days: 7 | 30) => ["review", "summary", days] as const,
};

export function usePreviewRRuleMutation() {
  return useMutation({
    mutationFn: (payload: RRulePreviewRequest) =>
      apiRequest<RRulePreviewResponse>("/items/rrule/preview", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
  });
}

export function useCompleteOccurrenceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) =>
      apiRequest<CompleteOccurrenceResponse>(`/items/${itemId}/complete-occurrence`, {
        method: "POST",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: itemKeys.all });
      void queryClient.invalidateQueries({ queryKey: reminderKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["review"] });
    },
  });
}

export function useICalTokensQuery(enabled = true) {
  return useQuery({
    queryKey: phase3Keys.icalTokens,
    queryFn: async () => {
      const res = await apiRequest<ICalTokenListResponse>("/ical/tokens");
      return res.tokens;
    },
    enabled,
  });
}

export function useCreateICalTokenMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateICalTokenRequest) =>
      apiRequest<ICalToken>("/ical/tokens", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: phase3Keys.icalTokens });
    },
  });
}

export function useRevokeICalTokenMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (tokenId: string) =>
      apiRequest<void>(`/ical/tokens/${tokenId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: phase3Keys.icalTokens });
    },
  });
}

export function useDailyBriefSettingsQuery(enabled = true) {
  return useQuery({
    queryKey: phase3Keys.briefSettings,
    queryFn: () => apiRequest<DailyBriefSettings>("/brief/settings"),
    enabled,
  });
}

export function useUpdateDailyBriefSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateDailyBriefSettingsRequest) =>
      apiRequest<DailyBriefSettings>("/brief/settings", {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: phase3Keys.briefSettings });
    },
  });
}

export function usePreviewDailyBriefMutation() {
  return useMutation({
    mutationFn: (payload: DailyBriefPreviewRequest) =>
      apiRequest<DailyBriefPreviewResponse>("/brief/preview", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
  });
}

export function useSendTestDailyBriefMutation() {
  return useMutation({
    mutationFn: (payload: DailyBriefPreviewRequest) =>
      apiRequest<DailyBriefSendTestResponse>("/brief/send-test", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
  });
}

export function useReviewSummaryQuery(days: 7 | 30, enabled = true) {
  return useQuery({
    queryKey: phase3Keys.reviewSummary(days),
    queryFn: () => apiRequest<ReviewSummaryResponse>(`/review/summary?days=${days}`),
    enabled,
  });
}

export function useReviewAIInsightMutation() {
  return useMutation({
    mutationFn: ({ days, timezone }: { days: 7 | 30; timezone?: string }) =>
      apiRequest<ReviewAIInsightResponse>("/review/ai-insight", {
        method: "POST",
        body: JSON.stringify({ days, timezone }),
      }),
  });
}
