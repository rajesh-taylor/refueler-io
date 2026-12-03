-- 3 Dec 2026. Applied; had no effect because the table belongs to supabase_admin.
-- Kept so the repo matches the project's migration history.
revoke insert, update, delete, truncate, references, trigger
  on table public.spatial_ref_sys from anon, authenticated;
