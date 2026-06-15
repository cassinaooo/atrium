"use client";

export default function GlobalError({ unstable_retry }: { unstable_retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "Georgia, serif", background: "#ede4d2", color: "#211b13" }}>
        <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 32, textAlign: "center" }}>
          <div>
            <p>Something went wrong.</p>
            <button onClick={() => unstable_retry()} style={{ marginTop: 16, padding: "10px 18px", background: "#97742f", color: "#fdf6e6", border: "none", borderRadius: 3 }}>
              Try again
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
