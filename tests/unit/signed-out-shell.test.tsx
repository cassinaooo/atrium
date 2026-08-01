// @vitest-environment jsdom
//
// Regression guard for the app's top production error source (Sentry
// READER-APP-18 / -B / -C): every event was on the LOGIN page.
//
// The root layout wraps the signed-out shell too, so its client effects ran for
// visitors with no session — VoiceProvider GET /api/profile and PushRegistrar
// POST /api/push/subscribe, both session-only, both guaranteed to 401. apiFetch
// reports every non-2xx to Sentry, so each signed-out login view manufactured
// errors while asking questions it already knew the answer to.
//
// Playwright can't cover this: the UI suite always runs with DISABLE_AUTH=true,
// which stubs a session in, so the signed-out shell never renders there. Hence a
// component test — it mounts the two components both ways and asserts the network
// stays silent when signed out (and still works when signed in, so the guard can't
// pass by simply breaking the feature).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const { apiFetchMock, permissionStateMock, subscribeForPushMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  permissionStateMock: vi.fn(),
  subscribeForPushMock: vi.fn(),
}));
vi.mock("@/lib/api-fetch", () => ({ apiFetch: apiFetchMock }));
vi.mock("@/lib/push-client", () => ({
  permissionState: permissionStateMock,
  subscribeForPush: subscribeForPushMock,
}));

import { VoiceProvider } from "@/context/VoiceProvider";
import PushRegistrar from "@/components/PushRegistrar";

// React needs this to run effects synchronously inside act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function render(node: React.ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  apiFetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ profile: { tts_voice: "flare" } }),
  });
  // A returning visitor who granted notifications on an earlier, signed-in visit:
  // the permission survives sign-out, which is exactly how the login page kept
  // firing push subscribes.
  permissionStateMock.mockReturnValue("granted");
  subscribeForPushMock.mockResolvedValue(true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe("signed-out shell makes no session-only API calls", () => {
  it("VoiceProvider does not fetch the profile when signed out", async () => {
    await render(<VoiceProvider signedIn={false}>hi</VoiceProvider>);
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it("VoiceProvider still fetches the profile when signed in", async () => {
    await render(<VoiceProvider signedIn>hi</VoiceProvider>);
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(apiFetchMock.mock.calls[0][0]).toBe("/api/profile");
  });

  it("PushRegistrar does not subscribe when signed out, even with permission granted", async () => {
    await render(<PushRegistrar signedIn={false} />);
    expect(subscribeForPushMock).not.toHaveBeenCalled();
  });

  it("PushRegistrar still re-syncs the subscription when signed in", async () => {
    await render(<PushRegistrar signedIn />);
    expect(subscribeForPushMock).toHaveBeenCalledTimes(1);
  });

  it("PushRegistrar stays silent when signed in without permission", async () => {
    permissionStateMock.mockReturnValue("default");
    await render(<PushRegistrar signedIn />);
    expect(subscribeForPushMock).not.toHaveBeenCalled();
  });
});
