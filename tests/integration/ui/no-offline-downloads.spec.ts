import { test, expect } from "@playwright/test";

test.describe("No offline download feature", () => {
  test("home screen has no Upload button", async ({ page }) => {
    await page.goto("/app");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("button", { name: /upload/i })).not.toBeAttached();
  });

  test("home screen has no file input", async ({ page }) => {
    await page.goto("/app");
    await page.waitForLoadState("networkidle");
    await expect(page.locator('input[type="file"]')).not.toBeAttached();
  });

  test("POST /api/items/file returns 404 or 405 (route removed)", async ({ request }) => {
    const res = await request.post("/app/api/items/file", {
      data: { fileName: "test.pdf", contentType: "application/pdf" },
    });
    // 404 = no route; 405 = Next.js matched /api/items/[id] which has no POST handler
    expect([404, 405]).toContain(res.status());
  });

  test("POST /api/items/file/confirm returns 404", async ({ request }) => {
    const res = await request.post("/app/api/items/file/confirm", {
      data: { filePath: "user/test.pdf", type: "pdf", title: "Test" },
    });
    expect(res.status()).toBe(404);
  });

  test("GET /api/items/[id]/file-url returns 404", async ({ request }) => {
    const res = await request.get("/app/api/items/fake-id/file-url");
    expect(res.status()).toBe(404);
  });
});
