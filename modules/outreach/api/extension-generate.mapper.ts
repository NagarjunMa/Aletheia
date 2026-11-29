import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { z } from "zod";
import type { MessageFocusUnavailableResponse } from "../domain/extension-generate.types";
import { getCorsHeaders } from "@/lib/cors";
import {
  getExtensionContractResponseHeaders,
  type ExtensionContractResult,
} from "@/lib/extension-contract";

import type { AttemptAdmissionResult } from "../domain/extension-generate.types";
import { retryAfterSeconds } from "../domain/generation-admission";

export function duplicateGenerationResponse(headers: Record<string, string>) {
  return NextResponse.json(
    {
      success: false,
      error:
        "This draft was already requested. Start a new draft to try again.",
      code: "DUPLICATE_GENERATION_REQUEST",
      billing: "none",
    },
    { status: 409, headers },
  );
}

export function continuationDeniedResponse(
  admission: Extract<AttemptAdmissionResult, { allowed: false }>,
  corsHeaders: Record<string, string>,
  compensation: object,
) {
  if (admission.unavailable)
    return NextResponse.json(
      {
        success: false,
        error: "Generation is temporarily unavailable",
        code: "QUOTA_SERVICE_UNAVAILABLE",
        ...compensation,
      },
      { status: 503, headers: corsHeaders },
    );
  return NextResponse.json(
    {
      success: false,
      error: "Generation limit reached",
      code: admission.code,
      resetTime: admission.retryTime,
      ...compensation,
    },
    {
      status: 429,
      headers: {
        ...corsHeaders,
        "Retry-After": String(retryAfterSeconds(admission.retryTime)),
      },
    },
  );
}

export function createGenerateCorsHeaders(request: NextRequest) {
  return {
    ...getCorsHeaders(request, {
      allowCredentials: true,
      methods: "GET, POST, OPTIONS",
    }),
    ...getExtensionContractResponseHeaders(),
  };
}

export function createRateLimitHeaders(rateLimit: {
  remainingRequests: number;
  resetTime: number;
  dailyLimit: number;
}) {
  return {
    "X-RateLimit-Limit": String(rateLimit.dailyLimit),
    "X-RateLimit-Remaining": String(rateLimit.remainingRequests),
    "X-RateLimit-Reset": String(rateLimit.resetTime),
  };
}

export function toZodErrorDetails(error: z.ZodError) {
  return error.issues.map((entry) => ({
    field: entry.path.join("."),
    message: entry.message,
  }));
}

export function contractFailureResponse(
  contract: Extract<ExtensionContractResult, { compatible: false }>,
  headers: Record<string, string>,
) {
  return NextResponse.json(contract.body, {
    status: contract.status,
    headers,
  });
}

export function candidateContextUnavailableResponse(
  headers: Record<string, string>,
) {
  return NextResponse.json(
    {
      success: false,
      error: "Candidate context is temporarily unavailable",
      code: "CANDIDATE_CONTEXT_UNAVAILABLE",
    },
    { status: 503, headers },
  );
}

export function messageFocusUnavailableResponse(
  headers: Record<string, string>,
) {
  return NextResponse.json<MessageFocusUnavailableResponse>(
    {
      success: false,
      error: "Message focus is not available yet",
      code: "MESSAGE_FOCUS_UNAVAILABLE",
      message: "Clear Message focus to use automatic generation.",
    },
    { status: 409, headers },
  );
}

export function messageFocusNoMatchResponse(headers: Record<string, string>) {
  return NextResponse.json(
    {
      success: false,
      error: "No eligible reviewed experience matches this focus",
      code: "MESSAGE_FOCUS_NO_MATCH",
      message: "Edit or clear Message focus, or confirm a matching fact.",
    },
    { status: 422, headers },
  );
}

export function evidenceSelectionUnavailableResponse(
  headers: Record<string, string>,
) {
  return NextResponse.json(
    {
      success: false,
      error: "Selected stories are unavailable for this draft",
      code: "EVIDENCE_SELECTION_UNAVAILABLE",
      message:
        "Choose eligible confirmed stories for this draft, or clear your selection to use automatic generation.",
      billing: "none",
    },
    { status: 422, headers },
  );
}
