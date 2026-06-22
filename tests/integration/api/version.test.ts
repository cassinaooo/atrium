import { describe, it, expect, afterEach } from "vitest";
import { GET } from "@/app/api/version/route";

const prev = { ...process.env };
afterEach(() => {
  process.env = { ...prev };
});

describe("GET /api/version (freshness — report the live deployment id)", () => {
  it("returns the current build id and is never cached", async () => {
    process.env.VERCEL_DEPLOYMENT_ID = "dpl_live_123";
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const body = (await res.json()) as { buildId: string };
    expect(body.buildId).toBe("dpl_live_123");
  });

  it('reports "dev" locally (no deploy id) so clients never reload', async () => {
    delete process.env.VERCEL_DEPLOYMENT_ID;
    delete process.env.VERCEL_GIT_COMMIT_SHA;
    delete process.env.NEXT_PUBLIC_BUILD_ID;
    const res = await GET();
    const body = (await res.json()) as { buildId: string };
    expect(body.buildId).toBe("dev");
  });
});
