import { create } from "zustand";

import { ApiError } from "./client";

/** Code of a function that this computer has not confirmed yet. */
export interface UntrustedFunction {
  name: string;
  source: string;
  sha256: string;
}

/** The code to review before ``error`` (of a request or a failing step) can go away, if that is what it needs. */
export function untrustedIn(error: unknown): UntrustedFunction[] | null {
  const { code, details } = (error ?? {}) as { code?: string | null; details?: Record<string, unknown> | null };
  return code === "untrusted_code" && Array.isArray(details?.functions) ? (details.functions as UntrustedFunction[]) : null;
}

interface ReviewState {
  /** The code being reviewed in the ReviewDialog. */
  functions: UntrustedFunction[] | null;
  answer: (allowed: boolean) => void;
  /** Shows the code; resolves to whether the user let it run. */
  ask: (functions: UntrustedFunction[]) => Promise<boolean>;
}

export const useReview = create<ReviewState>((set, get) => ({
  functions: null,
  answer: () => undefined,
  ask: (functions) => {
    get().answer(false); // another review was open
    return new Promise((resolve) => {
      set({
        functions,
        answer: (allowed) => {
          set({ functions: null, answer: () => undefined });
          resolve(allowed);
        },
      });
    });
  },
}));

/**
 * Sends ``request``. When it needs to run code that this computer has not confirmed, the user reviews it and, if they
 * allow it, the request is sent again; otherwise it fails with ``untrusted_code`` and nothing has changed.
 */
export async function withReview<T>(request: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await request();
    } catch (error) {
      const functions = error instanceof ApiError ? untrustedIn(error) : null;
      if (!functions || !(await useReview.getState().ask(functions))) throw error;
    }
  }
}
