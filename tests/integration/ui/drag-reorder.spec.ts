import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Load .env.test so the test process can reach the local Supabase REST API
const envPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

function supaHeaders() {
  return {
    apikey: SUPA_KEY,
    Authorization: `Bearer ${SUPA_KEY}`,
    "Content-Type": "application/json",
  };
}
async function supaGet(table: string, qs: string) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, {
    headers: supaHeaders(),
  });
  return r.json();
}
async function supaDelete(table: string, qs: string) {
  await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, {
    method: "DELETE",
    headers: supaHeaders(),
  });
}
async function supaInsert(table: string, rows: object[]) {
  await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...supaHeaders(), Prefer: "return=minimal" },
    body: JSON.stringify(rows),
  });
}

async function reseedItems() {
  const users = await supaGet("users", "google_id=eq.test-user&select=id");
  if (!users?.[0]?.id) throw new Error("test-user not found in DB");
  const userId = users[0].id;

  await supaDelete("items", `user_id=eq.${userId}`);
  await supaInsert("items", [
    {
      user_id: userId,
      type: "link",
      title: "Drag Item Alpha",
      url: "https://example.com/alpha",
      position: 1,
      is_read: false,
    },
    {
      user_id: userId,
      type: "link",
      title: "Drag Item Beta",
      url: "https://example.com/beta",
      position: 2,
      is_read: false,
    },
    {
      user_id: userId,
      type: "link",
      title: "Drag Item Gamma",
      url: "https://example.com/gamma",
      position: 3,
      is_read: false,
    },
  ]);
}

test.describe.configure({ mode: "serial" });

test.describe("Drag to reorder", () => {
  // Reseed before EACH test so a CI retry starts from a known state, not the
  // mutated leftovers of a prior (reorder-mutating) run.
  test.beforeEach(async () => {
    await reseedItems();
  });

  // ── Functional test ────────────────────────────────────────────────────────
  // Drags item 3 (Gamma) to position 1 and asserts both DOM order and the
  // API /api/items response reflect the new order.  Fails now because there is
  // no drag handler; will pass after dnd-kit SortableContext is wired in.
  test("drag item 3 to position 1 reorders DOM and persists to API", async ({
    page,
  }) => {
    await page.goto("/");
    const cards = page.locator('[data-testid="item-card"]');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });

    // Confirm initial order
    await expect(cards.nth(0)).toContainText("Drag Item Alpha");
    await expect(cards.nth(1)).toContainText("Drag Item Beta");
    await expect(cards.nth(2)).toContainText("Drag Item Gamma");

    const box3 = await cards.nth(2).boundingBox();
    const box1 = await cards.nth(0).boundingBox();
    if (!box3 || !box1) throw new Error("Could not get card bounding boxes");

    const dragX = box3.x + box3.width / 2;
    const dragStartY = box3.y + box3.height / 2;
    // Drop target: above the centre of card 1 so the sort detects it as "before"
    const dropY = box1.y + 4;

    // Listen for the reorder POST BEFORE triggering the drag so we can wait
    // for it to complete regardless of server compilation latency (first-run
    // Next.js builds can take several seconds).
    const reorderDone = page.waitForResponse(
      (resp) =>
        resp.url().includes("/api/items/reorder") && resp.status() === 200,
      { timeout: 15_000 }
    );

    // Simulate desktop mouse drag: mousedown → move past activation threshold
    // → sweep to drop target → mouseup.  MouseSensor activates after 10px.
    await page.mouse.move(dragX, dragStartY);
    await page.mouse.down();
    // Cross the 10px activation threshold
    await page.mouse.move(dragX, dragStartY - 15);
    // Sweep to the drop position in small steps
    const steps = 25;
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(
        dragX,
        dragStartY - 15 + ((dropY - (dragStartY - 15)) * i) / steps
      );
    }
    await page.mouse.up();

    // Optimistic UI must reflect new order immediately
    await expect(cards.nth(0)).toContainText("Drag Item Gamma", {
      timeout: 3_000,
    });
    await expect(cards.nth(1)).toContainText("Drag Item Alpha");
    await expect(cards.nth(2)).toContainText("Drag Item Beta");

    // Wait for the server write to complete, then verify persistence via API
    await reorderDone;
    const apiOrder = await page.evaluate(async () => {
      const res = await fetch("/api/items");
      const { items } = await res.json();
      return (items as { title: string }[]).map((i) => i.title);
    });
    expect(apiOrder[0]).toBe("Drag Item Gamma");
    expect(apiOrder[1]).toBe("Drag Item Alpha");
    expect(apiOrder[2]).toBe("Drag Item Beta");
  });

  // ── Visual regression test ─────────────────────────────────────────────────
  // Captures the item card in idle state (no drag active) and compares it to
  // the committed baseline.  This is the hard-constraint assertion: the card
  // must look pixel-identical before and after DnD is layered on top.
  //
  // FIRST RUN: run with --update-snapshots to create the baseline before the
  // DnD implementation lands.  Subsequent runs compare without updating.
  test("item card idle appearance is unchanged after DnD is enabled", async ({
    page,
  }) => {
    await page.goto("/");
    const card = page.locator('[data-testid="item-card"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });

    // Belt-and-suspenders: also assert programmatically that no transform or
    // opacity is applied to the card wrapper in idle state.
    const styles = await card.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return {
        transform: cs.transform,
        opacity: cs.opacity,
        boxShadow: cs.boxShadow,
        border: cs.border,
        borderRadius: cs.borderRadius,
      };
    });
    expect(styles.transform).toBe("none");
    expect(styles.opacity).toBe("1");

    // Pixel-level snapshot comparison. Mask the lower-right date — it reflects
    // the seed row's created_at (≈ today), which would otherwise change daily.
    await expect(card).toHaveScreenshot("item-card-idle.png", {
      maxDiffPixelRatio: 0.01,
      mask: [card.locator('[data-testid="card-date"]')],
    });
  });
});
