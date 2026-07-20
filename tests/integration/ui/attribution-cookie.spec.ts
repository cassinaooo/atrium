// The attribution proxy on a REAL server (basePath /app in play): a visit that
// carries utm_*/ref/code must set the atrium_attr cookie (last-touch overwrite)
// without disturbing rendering; a plain visit must leave it alone. DISABLE_AUTH
// is on for UI tests, so the login-redirect branch is exercised in
// tests/unit/proxy.test.ts, not here.
import { test, expect } from "./_fixtures";

const COOKIE = "atrium_attr";

async function attrCookie(context: { cookies(): Promise<{ name: string; value: string }[]> }) {
  const all = await context.cookies();
  const c = all.find((x) => x.name === COOKIE);
  return c ? JSON.parse(decodeURIComponent(c.value)) : null;
}

test("param-bearing visit sets the attribution cookie; later touch overwrites it", async ({
  page,
  context,
}) => {
  await page.goto("/app/?utm_source=e2e-src&utm_campaign=e2e-camp&ref=e2e-ref&code=e2e-code");
  await expect(page.getByTestId("tab-active")).toBeVisible(); // page rendered normally

  let attr = await attrCookie(context);
  expect(attr).toMatchObject({
    utm_source: "e2e-src",
    utm_campaign: "e2e-camp",
    ref: "e2e-ref",
    code: "e2e-code",
  });

  // Last touch wins: a later param-bearing visit replaces the whole capture.
  await page.goto("/app/settings?utm_source=e2e-later");
  attr = await attrCookie(context);
  expect(attr.utm_source).toBe("e2e-later");
  expect(attr.ref).toBeUndefined();

  // A plain navigation leaves the captured attribution untouched.
  await page.goto("/app/");
  attr = await attrCookie(context);
  expect(attr.utm_source).toBe("e2e-later");
});

test("plain visit sets no attribution cookie", async ({ page, context }) => {
  await page.goto("/app/");
  await expect(page.getByTestId("tab-active")).toBeVisible();
  expect(await attrCookie(context)).toBeNull();
});
