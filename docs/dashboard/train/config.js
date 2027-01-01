/* Public runtime config for optional Supabase cloud sync (registered mode).
 *
 * Leave blank to run in 100% Guest Mode (localStorage only, zero setup required).
 * NOTE: SUPABASE_ANON_KEY is a public client key protected by Postgres Row-Level
 * Security (see supabase/schema.sql). Never put service_role keys or secrets here.
 */
window.TRAINER_CONFIG = {
  SUPABASE_URL: "https://ojvnwivpgysfyppdlgmw.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_MSqp9ck6rxLYyTUvpmi4_w_nyh61-Ht"
};
