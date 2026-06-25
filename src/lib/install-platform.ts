// Pure, browser-API-free platform logic for the PWA install prompt. Kept
// separate from install-client.ts (which touches navigator/window) so the rules
// are exhaustively unit-testable — the same posture as push-platform.ts for Web
// Push. The two install MECHANISMS differ by platform:
//   • Android / desktop Chromium fire `beforeinstallprompt`, so we can drive a
//     real install from our own UI ("native").
//   • iOS Safari has NO programmatic prompt — the only path is the user manually
//     choosing Share → "Add to Home Screen", so we show a guide ("ios-guide").
//   • Everything else (already installed, or a browser that can do neither) has
//     no install affordance ("none").

export type InstallMethod = "native" | "ios-guide" | "none";

// An iOS device (iPhone/iPad/iPod). NOTE: iPadOS Safari can masquerade as a Mac;
// that case needs `navigator.maxTouchPoints` which isn't in the UA string, so it
// is handled in the browser wrapper (install-client.ts), not here.
export function isIos(ua: string): boolean {
  return /iPad|iPhone|iPod/.test(ua);
}

// Real iOS Safari — the ONLY iOS context where "Add to Home Screen" exists. iOS
// in-app browsers (Chrome=CriOS, Firefox=FxiOS, Edge=EdgiOS, Opera=OPiOS) and
// embedded webviews (Facebook, Instagram, Line, the Google app=GSA, WeChat) can't
// install, so we must not show the guide there — it would be dead instructions.
const IOS_IN_APP =
  /CriOS|FxiOS|EdgiOS|OPiOS|FBAN|FBAV|FB_IAB|Instagram|Line\/|GSA|MicroMessenger/i;

export function isIosSafari(ua: string): boolean {
  if (!isIos(ua)) return false;
  if (IOS_IN_APP.test(ua)) return false;
  // Genuine Safari carries both "Safari" and the "Version/" token; webviews
  // without a browser chrome typically lack one of them.
  return /Safari/.test(ua) && /Version\//.test(ua);
}

export function installMethod(i: {
  isStandalone: boolean;
  hasDeferredPrompt: boolean;
  isIosSafari: boolean;
}): InstallMethod {
  // Already a Home-Screen app → nothing to offer, on any platform.
  if (i.isStandalone) return "none";
  // A captured beforeinstallprompt is the strongest signal we can really install.
  if (i.hasDeferredPrompt) return "native";
  // iOS Safari tab: no event will ever fire — guide the manual A2HS flow.
  if (i.isIosSafari) return "ios-guide";
  return "none";
}
