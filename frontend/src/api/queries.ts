import { useQuery } from "@tanstack/react-query";

import { getJson } from "./client";
import type { Health, Operation } from "./types";

export function useHealth() {
  return useQuery({
    queryKey: ["health"],
    queryFn: () => getJson<Health>("/health"),
    refetchInterval: 15_000,
    retry: false,
  });
}

export function useOperations(language: string) {
  return useQuery({
    queryKey: ["operations", language],
    queryFn: () => getJson<Operation[]>(`/operations?lang=${encodeURIComponent(language)}`),
    staleTime: Infinity,
  });
}
