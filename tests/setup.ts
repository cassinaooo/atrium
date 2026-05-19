// Provide placeholder env vars so module-level initializations don't crash.
// Real values come from .env.test in Docker or from the environment locally.
process.env.AUTH_SECRET ??= "test-secret-must-be-at-least-32-characters-pad";
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://placeholder.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_placeholder";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_placeholder";
process.env.NEXTAUTH_URL ??= "http://localhost:3000";
