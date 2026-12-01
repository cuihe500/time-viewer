import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "./client";
import type { components } from "./schema";

export type HealthResponse = components["schemas"]["HealthResponse"];

export const healthQueryKey = ["system", "health"] as const;

export function fetchHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/health");
}

export function useHealthQuery() {
  return useQuery({
    queryKey: healthQueryKey,
    queryFn: fetchHealth,
    retry: 1,
    refetchInterval: 60_000,
  });
}
