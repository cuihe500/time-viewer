import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { itemKeys } from "./items";
import type { components } from "./schema";

export type AICapability = components["schemas"]["AICapability"];
export type AIProviderConfig = components["schemas"]["AIProviderConfig"];
export type AIProviderListResponse = components["schemas"]["AIProviderListResponse"];
export type UpsertAIProviderRequest = components["schemas"]["UpsertAIProviderRequest"];
export type TestAIProviderRequest = components["schemas"]["TestAIProviderRequest"];
export type TestAIProviderResponse = components["schemas"]["TestAIProviderResponse"];
export type Capture = components["schemas"]["Capture"];
export type CapturePreview = components["schemas"]["CapturePreview"];
export type PreviewItem = components["schemas"]["PreviewItem"];
export type CaptureListResponse = components["schemas"]["CaptureListResponse"];
export type CreateTextCaptureRequest = components["schemas"]["CreateTextCaptureRequest"];
export type ConfirmCaptureItemInput = components["schemas"]["ConfirmCaptureItemInput"];
export type ConfirmCaptureRequest = components["schemas"]["ConfirmCaptureRequest"];
export type ConfirmCaptureResponse = components["schemas"]["ConfirmCaptureResponse"];
export type SourceCapture = components["schemas"]["SourceCapture"];
export type FieldDiff = components["schemas"]["FieldDiff"];
export type UpdatePatchItem = components["schemas"]["UpdatePatchItem"];
export type UpdateCapturePreview = components["schemas"]["UpdateCapturePreview"];
export type ConfirmUpdateCaptureRequest = components["schemas"]["ConfirmUpdateCaptureRequest"];
export type NLQueryRequest = components["schemas"]["NLQueryRequest"];
export type NLQueryResponse = components["schemas"]["NLQueryResponse"];

export const aiKeys = {
  all: ["ai"] as const,
  providers: () => [...aiKeys.all, "providers"] as const,
  captures: () => [...aiKeys.all, "captures"] as const,
  capture: (captureId: string) => [...aiKeys.captures(), captureId] as const,
};

export function useAIProvidersQuery(enabled = true) {
  return useQuery({
    queryKey: aiKeys.providers(),
    queryFn: () => apiRequest<AIProviderListResponse>("/ai/providers"),
    enabled,
  });
}

export function useUpsertAIProviderMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      capability,
      payload,
    }: {
      capability: AICapability;
      payload: UpsertAIProviderRequest;
    }) =>
      apiRequest<AIProviderConfig>(`/ai/providers/${capability}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiKeys.providers() });
    },
  });
}

export function useTestAIProviderMutation() {
  return useMutation({
    mutationFn: ({
      capability,
      payload,
    }: {
      capability: AICapability;
      payload?: TestAIProviderRequest;
    }) =>
      apiRequest<TestAIProviderResponse>(`/ai/providers/${capability}/test`, {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      }),
  });
}

export function useCapturesQuery(limit = 10, enabled = true) {
  return useQuery({
    queryKey: [...aiKeys.captures(), limit],
    queryFn: async () => {
      const res = await apiRequest<CaptureListResponse>(`/captures?limit=${limit}`);
      return res.captures;
    },
    enabled,
  });
}

export function useCreateTextCaptureMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateTextCaptureRequest) =>
      apiRequest<Capture>("/captures/text", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiKeys.captures() });
    },
  });
}

export function useCreateVoiceCaptureMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      audio,
      filename,
      hint,
      timezone,
    }: {
      audio: Blob;
      filename: string;
      hint?: string;
      timezone?: string;
    }) => {
      const form = new FormData();
      form.append("audio", audio, filename);
      if (hint && hint.trim()) form.append("hint", hint.trim());
      if (timezone && timezone.trim()) form.append("timezone", timezone.trim());
      return apiRequest<Capture>("/captures/voice", {
        method: "POST",
        body: form,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiKeys.captures() });
    },
  });
}

export function useConfirmCaptureMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      captureId,
      payload,
    }: {
      captureId: string;
      payload: ConfirmCaptureRequest;
    }) =>
      apiRequest<ConfirmCaptureResponse>(`/captures/${captureId}/confirm`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiKeys.captures() });
      void queryClient.invalidateQueries({ queryKey: itemKeys.lists() });
    },
  });
}

export function useDiscardCaptureMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (captureId: string) =>
      apiRequest<Capture>(`/captures/${captureId}/discard`, {
        method: "POST",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiKeys.captures() });
    },
  });
}

export function useCreateImageCaptureMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      image,
      filename,
      hint,
      timezone,
    }: {
      image: Blob;
      filename: string;
      hint?: string;
      timezone?: string;
    }) => {
      const form = new FormData();
      form.append("image", image, filename);
      if (hint && hint.trim()) form.append("hint", hint.trim());
      if (timezone && timezone.trim()) form.append("timezone", timezone.trim());
      return apiRequest<Capture>("/captures/image", {
        method: "POST",
        body: form,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiKeys.captures() });
    },
  });
}

export function useCreateUpdateCaptureMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateTextCaptureRequest) =>
      apiRequest<Capture>("/captures/update", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiKeys.captures() });
    },
  });
}

export function useConfirmUpdateCaptureMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      captureId,
      payload,
    }: {
      captureId: string;
      payload: ConfirmUpdateCaptureRequest;
    }) =>
      apiRequest<ConfirmCaptureResponse>(`/captures/${captureId}/confirm-update`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiKeys.captures() });
      void queryClient.invalidateQueries({ queryKey: itemKeys.all });
    },
  });
}

export function useAIQueryMutation() {
  return useMutation({
    mutationFn: (payload: NLQueryRequest) =>
      apiRequest<NLQueryResponse>("/ai/query", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
  });
}
