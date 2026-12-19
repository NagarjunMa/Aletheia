// Supabase Server Configuration
// Created: December 7, 2024
// Purpose: Server-side Supabase client for Server Actions and SSR

import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { User } from "@supabase/supabase-js";
import type { Database, TablesInsert } from "@/lib/database/types";
import { createLogger } from "@/lib/logger";

const log = createLogger("supabase-server");

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have proxy refreshing
            // user sessions.
          }
        },
      },
    },
  );
}

function getServiceClientConfig() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY environment variable is not set",
    );
  }
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL environment variable is not set");
  }

  return { serviceRoleKey, supabaseUrl };
}

// Cookie-less, typed service-role client for privileged server operations
// whose authorization was established before this client is created. It must
// never be returned to browser code or used as a substitute for ownership
// checks.
export function createStatelessServiceClient() {
  const { serviceRoleKey, supabaseUrl } = getServiceClientConfig();
  return createSupabaseJsClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Cookie-less service-role client for Bearer-token API routes (extension
// endpoints). Intentionally untyped because those routes historically rely on
// JSONB and dynamic table access; tighten them in a dedicated refactor.
export function createBearerServiceClient() {
  const { serviceRoleKey, supabaseUrl } = getServiceClientConfig();
  return createSupabaseJsClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Anon-key Supabase client used by extension routes only to validate Bearer
// JWTs via `auth.getUser(accessToken)`. Validates env vars at call time.
export function createBearerAuthClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL environment variable is not set");
  }
  if (!anonKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_ANON_KEY environment variable is not set",
    );
  }
  return createSupabaseJsClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** User-data requests retain the verified Bearer JWT and table RLS. */
export function createBearerDataClient(accessToken: string) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey || !accessToken)
    throw new Error("Bearer data client is not configured");
  return createSupabaseJsClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Helper function to check if user exists and create profile if needed
export async function ensureUserProfile(user: User) {
  const supabase = await createClient();

  // Check if profile exists
  const { data: existingProfile } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", user.id)
    .single();

  if (existingProfile) {
    return existingProfile;
  }

  // Create profile if it doesn't exist
  const insert: TablesInsert<"profiles"> = {
    id: user.id,
    email: user.email ?? "",
    full_name:
      (user.user_metadata?.full_name as string) ??
      user.email?.split("@")[0] ??
      null,
    avatar_url: (user.user_metadata?.avatar_url as string) ?? null,
    preferences: {
      theme: "system",
      language: "en",
      notifications: true,
      auto_save: true,
      default_category: "general",
    },
  };

  const { data: newProfile, error } = await supabase
    .from("profiles")
    .insert(insert)
    .select()
    .single();

  if (error) {
    log.error(
      { errorCode: "SUPABASE_PROFILE_CREATE_FAILED" },
      "Error creating profile",
    );
    throw error;
  }

  log.info({ userId: user.id.substring(0, 12) }, "Profile created");
  return newProfile;
}
