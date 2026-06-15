"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { brand } from "@/app/_components/brand";

export default function Login() {
  const router = useRouter();
  return (
    <div className="landing">
      <div className="landing-hero" style={{ justifyContent: "center", alignItems: "center", textAlign: "center" }}>
        <div className="wordmark" style={{ fontSize: 22 }}>{brand.name}</div>
        <p style={{ color: "var(--ink-soft)", fontSize: 15, margin: "12px 0 28px", maxWidth: 280 }}>
          Sign in to your collection.
        </p>
        <button
          className="btn btn-ghost btn-lg"
          style={{ background: "#fff", minWidth: 260 }}
          onClick={() => router.push("/")}
        >
          <GoogleMark /> Continue with Google
        </button>
        <p style={{ color: "var(--muted)", fontSize: 12, marginTop: 18, maxWidth: 280 }}>
          We’ll only ask for notification permission when you choose to turn it on.
        </p>
      </div>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.6 30.2 0 24 0 14.6 0 6.4 5.4 2.5 13.3l7.9 6.1C12.3 13.3 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.5 3-2.2 5.5-4.7 7.2l7.3 5.6c4.3-3.9 6.9-9.7 6.9-17.3z" />
      <path fill="#FBBC05" d="M10.4 28.6c-.5-1.5-.8-3-.8-4.6s.3-3.1.8-4.6l-7.9-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.5 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.2 0 11.5-2 15.3-5.5l-7.3-5.6c-2 1.4-4.7 2.3-8 2.3-6.3 0-11.7-3.8-13.6-9.1l-7.9 6.1C6.4 42.6 14.6 48 24 48z" />
    </svg>
  );
}
