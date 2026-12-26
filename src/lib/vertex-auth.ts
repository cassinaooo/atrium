import { GoogleAuth } from "google-auth-library";

// Shared Vertex AI auth + endpoint seam (server-only — pulls
// google-auth-library). Extracted from tts.ts when refine.ts became the second
// Vertex caller, so the credential path stays in ONE place.
//
// Two credential paths:
//  - Deployed (Vercel): GOOGLE_APPLICATION_CREDENTIALS_JSON = the raw
//    service-account JSON key (wired in from Secret Manager via terraform).
//  - Local dev: Application Default Credentials (the VM's `gcloud` identity).
//
// Memoized at module scope: google-auth-library caches the minted access token
// ON the auth/client instance (auto-refreshing ~5 min before expiry), so reusing
// one GoogleAuth across warm invocations skips a ~100-300ms token mint per call.
// Lazy (not warmed at import) so it never does network I/O at module load. Resets
// on cold start, as you'd expect on serverless.

const LOCATION = process.env.VERTEX_LOCATION ?? "us-central1";
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";

let cachedAuth: { auth: GoogleAuth; projectFromKey?: string } | undefined;

function resolveAuth(): { auth: GoogleAuth; projectFromKey?: string } {
  if (cachedAuth) return cachedAuth;
  const raw = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (raw && raw.trim()) {
    const credentials = JSON.parse(raw);
    cachedAuth = {
      auth: new GoogleAuth({ credentials, scopes: SCOPE }),
      projectFromKey: credentials.project_id,
    };
  } else {
    cachedAuth = { auth: new GoogleAuth({ scopes: SCOPE }) };
  }
  return cachedAuth;
}

// Test-only: drop the memoized auth so each case starts clean.
export function resetVertexAuthCache(): void {
  cachedAuth = undefined;
}

async function getAccessToken(auth: GoogleAuth): Promise<string> {
  const client = await auth.getClient();
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("Failed to obtain a Google access token for Vertex");
  return token;
}

export async function resolveProjectAndToken(): Promise<{ project: string; token: string }> {
  const { auth, projectFromKey } = resolveAuth();
  const project =
    process.env.VERTEX_PROJECT_ID ||
    projectFromKey ||
    (await auth.getProjectId().catch(() => undefined));
  if (!project) {
    throw new Error(
      "Missing GCP project ID for Vertex AI — set VERTEX_PROJECT_ID or GOOGLE_APPLICATION_CREDENTIALS_JSON"
    );
  }
  const token = await getAccessToken(auth);
  return { project, token };
}

export function vertexModelEndpoint(project: string, model: string, op: string): string {
  return (
    `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${project}` +
    `/locations/${LOCATION}/publishers/google/models/${model}:${op}`
  );
}
