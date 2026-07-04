import { createBrowserClient } from "@supabase/ssr";

import type { Database } from "@/lib/database.types";

export function createClient() {
  // Placeholder fallbacks keep static prerendering working before the env is
  // configured; the proxy redirects unconfigured apps to /setup at runtime,
  // so this client is never used against the placeholder values.
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder.supabase.co",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "placeholder-anon-key",
  );
}
