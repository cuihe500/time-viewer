import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiRequest } from "./client";
import type { components } from "./schema";

export type User = components["schemas"]["User"];
export type AuthStatusResponse = components["schemas"]["AuthStatusResponse"];
export type AuthUserResponse = components["schemas"]["AuthUserResponse"];
export type RegisterRequest = components["schemas"]["RegisterRequest"];
export type LoginRequest = components["schemas"]["LoginRequest"];
export type SystemInvite = components["schemas"]["SystemInvite"];
export type SystemInviteListResponse = components["schemas"]["SystemInviteListResponse"];
export type CreateSystemInviteRequest = components["schemas"]["CreateSystemInviteRequest"];

export const authKeys = {
  status: ["auth", "status"] as const,
  me: ["auth", "me"] as const,
  invites: ["auth", "invites"] as const,
};

export function useAuthStatusQuery() {
  return useQuery({
    queryKey: authKeys.status,
    queryFn: () => apiRequest<AuthStatusResponse>("/auth/status"),
    staleTime: 60_000,
  });
}

export function useMeQuery() {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: async (): Promise<User | null> => {
      try {
        const res = await apiRequest<AuthUserResponse>("/auth/me");
        return res.user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          return null;
        }
        throw err;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
}

export function useLoginMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: LoginRequest) =>
      apiRequest<AuthUserResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(authKeys.me, data.user);
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });
}

export function useRegisterMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: RegisterRequest) =>
      apiRequest<AuthUserResponse>("/auth/register", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(authKeys.me, data.user);
      void queryClient.invalidateQueries({ queryKey: authKeys.status });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });
}

export function useLogoutMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<void>("/auth/logout", {
        method: "POST",
      }),
    onSuccess: () => {
      queryClient.setQueryData(authKeys.me, null);
      queryClient.removeQueries({ queryKey: ["projects"] });
      queryClient.removeQueries({ queryKey: authKeys.invites });
    },
  });
}

export function useSystemInvitesQuery(enabled: boolean) {
  return useQuery({
    queryKey: authKeys.invites,
    queryFn: () => apiRequest<SystemInviteListResponse>("/auth/invites"),
    enabled,
  });
}

export function useCreateSystemInviteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload?: CreateSystemInviteRequest) =>
      apiRequest<SystemInvite>("/auth/invites", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: authKeys.invites });
    },
  });
}
