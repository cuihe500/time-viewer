import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { projectKeys } from "./projects";
import type { components } from "./schema";

export type NotificationChannelType = components["schemas"]["NotificationChannelType"];
export type NotificationChannelConfigInput = components["schemas"]["NotificationChannelConfigInput"];
export type NotificationChannel = components["schemas"]["NotificationChannel"];
export type NotificationChannelListResponse = components["schemas"]["NotificationChannelListResponse"];
export type CreateNotificationChannelRequest = components["schemas"]["CreateNotificationChannelRequest"];
export type UpdateNotificationChannelRequest = components["schemas"]["UpdateNotificationChannelRequest"];
export type TestNotificationChannelResponse = components["schemas"]["TestNotificationChannelResponse"];
export type ReminderTriggerType = components["schemas"]["ReminderTriggerType"];
export type ReminderStatus = components["schemas"]["ReminderStatus"];
export type Reminder = components["schemas"]["Reminder"];
export type ReminderDeliveryLog = components["schemas"]["ReminderDeliveryLog"];
export type ReminderListResponse = components["schemas"]["ReminderListResponse"];
export type ReminderCenterResponse = components["schemas"]["ReminderCenterResponse"];
export type CreateReminderRequest = components["schemas"]["CreateReminderRequest"];

export const reminderKeys = {
  all: ["reminders"] as const,
  center: (status?: ReminderStatus) => [...reminderKeys.all, "center", status ?? "all"] as const,
  item: (itemId: string) => [...reminderKeys.all, "item", itemId] as const,
  channels: ["notification-channels"] as const,
};

export function useNotificationChannelsQuery(enabled = true) {
  return useQuery({
    queryKey: reminderKeys.channels,
    queryFn: async () => {
      const res = await apiRequest<NotificationChannelListResponse>("/notification-channels");
      return res.channels;
    },
    enabled,
  });
}

export function useCreateNotificationChannelMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateNotificationChannelRequest) =>
      apiRequest<NotificationChannel>("/notification-channels", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reminderKeys.channels });
    },
  });
}

export function useUpdateNotificationChannelMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ channelId, payload }: { channelId: string; payload: UpdateNotificationChannelRequest }) =>
      apiRequest<NotificationChannel>(`/notification-channels/${channelId}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reminderKeys.channels });
    },
  });
}

export function useDeleteNotificationChannelMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (channelId: string) =>
      apiRequest<void>(`/notification-channels/${channelId}`, { method: "DELETE" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reminderKeys.channels });
    },
  });
}

export function useTestNotificationChannelMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (channelId: string) =>
      apiRequest<TestNotificationChannelResponse>(`/notification-channels/${channelId}/test`, {
        method: "POST",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reminderKeys.all });
    },
  });
}

export function useReminderCenterQuery(enabled = true) {
  return useQuery({
    queryKey: reminderKeys.center(),
    queryFn: () => apiRequest<ReminderCenterResponse>("/reminders?limit=40"),
    enabled,
    refetchInterval: 30_000,
  });
}

export function useItemRemindersQuery(itemId: string | null) {
  return useQuery({
    queryKey: reminderKeys.item(itemId ?? ""),
    queryFn: async () => {
      const res = await apiRequest<ReminderListResponse>(`/items/${itemId}/reminders`);
      return res.reminders;
    },
    enabled: Boolean(itemId),
  });
}

export function useCreateItemReminderMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, payload }: { itemId: string; payload: CreateReminderRequest }) =>
      apiRequest<Reminder>(`/items/${itemId}/reminders`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (_rem, vars) => {
      void queryClient.invalidateQueries({ queryKey: reminderKeys.item(vars.itemId) });
      void queryClient.invalidateQueries({ queryKey: reminderKeys.all });
    },
  });
}

export function useDeleteReminderMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ reminderId }: { reminderId: string; itemId?: string }) =>
      apiRequest<void>(`/reminders/${reminderId}`, { method: "DELETE" }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: reminderKeys.all });
      if (vars.itemId) {
        void queryClient.invalidateQueries({ queryKey: reminderKeys.item(vars.itemId) });
      }
    },
  });
}

export function useSetProjectMuteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, muted }: { projectId: string; muted: boolean }) =>
      apiRequest(`/projects/${projectId}/mute`, {
        method: "PATCH",
        body: JSON.stringify({ muted }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectKeys.all });
    },
  });
}
