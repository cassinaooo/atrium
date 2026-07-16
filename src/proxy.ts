// Next 16 proxy (the renamed middleware): the ONE seam every page request
// crosses, used for two things —
//   1. Attribution capture: utm_* / ref / code query params are stashed in the
//      atrium_attr cookie (last touch wins) so they survive the OAuth
//      round-trip; provisionUser persists them at first sign-in.
//   2. Login redirect WITH the target preserved: anonymous hits on protected
//      app pages go to /login?callbackUrl=<path+query> (the layouts' bare
//      redirect("/login") stays as the authenticated-validity backstop — this
//      cookie sniff is presence-only, not verification).
// Apex requests (the logged-out landing rewrite) pass through untouched apart
// from the Set-Cookie; a redirect here would break the landing page.
//
// Runs BEFORE next.config rewrites (headers → redirects → proxy → rewrites), so
// it also sees apex visits like atriumreader.com/?utm_source=… — which is why
// the landing page needs no param-forwarding of its own.
import { NextResponse, type NextRequest } from "next/server";
import {
  ATTRIBUTION_COOKIE,
  ATTRIBUTION_MAX_AGE_S,
  decideProxyAction,
  serializeAttribution,
} from "@/lib/attribution";

export const config = {
  // Pages only: skip route handlers, Next internals, and anything with a file
  // extension (static assets, sw.js, icons…). Next prefixes each pattern with
  // the /app basePath at build time; the bare "/" entry is what matches /app
  // itself (the landing CTA target) — the wildcard pattern only matches paths
  // BELOW it. Apex (basePath-less) requests never reach the proxy at all,
  // which is why the landing page forwards params on its CTA links itself.
  matcher: ["/", "/((?!api|_next|.*\\..*).*)"],
};

// Session-cookie NAMES ONLY (presence check — validation stays in the layouts'
// auth()). Must match the pair next.config's apex redirect keys on.
const SESSION_COOKIES = ["__Secure-authjs.session-token", "authjs.session-token"];

function stripAppBase(pathname: string): string {
  return pathname.replace(/^\/app(?=\/|$)/, "") || "/";
}

export default function proxy(request: NextRequest): NextResponse {
  // request.nextUrl is basePath-aware on a real server, but be defensive about
  // whether the prefix was stripped (unit tests construct raw NextRequests).
  const rawPath = new URL(request.url).pathname;
  const inApp =
    request.nextUrl.basePath === "/app" || rawPath === "/app" || rawPath.startsWith("/app/");
  const path = inApp ? stripAppBase(rawPath) : rawPath;

  const decision = decideProxyAction({
    path,
    search: request.nextUrl.searchParams,
    hasSession: SESSION_COOKIES.some((name) => request.cookies.has(name)),
    disableAuth: process.env.DISABLE_AUTH === "true",
    inApp,
    now: Date.now(),
  });

  const response = decision.loginRedirect
    ? NextResponse.redirect(new URL(`/app${decision.loginRedirect}`, request.url))
    : NextResponse.next();

  if (decision.capture) {
    response.cookies.set({
      name: ATTRIBUTION_COOKIE,
      value: serializeAttribution(decision.capture),
      maxAge: ATTRIBUTION_MAX_AGE_S,
      path: "/",
      sameSite: "lax",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
    });
  }

  return response;
}
