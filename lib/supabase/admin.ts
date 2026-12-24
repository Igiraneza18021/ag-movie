import { createClient } from "@supabase/supabase-js"

type AdminSupabaseOptions = {
  requireServiceRole?: boolean
}

export function createAdminSupabaseClient(options: AdminSupabaseOptions = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const requireServiceRole = options.requireServiceRole ?? false

  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL is missing.")

  if (requireServiceRole && !serviceRoleKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for this operation.")
  }

  const selectedKey = requireServiceRole ? serviceRoleKey : serviceRoleKey || anonKey
  if (!selectedKey) throw new Error("Supabase credentials are missing.")

  return createClient(url, selectedKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
