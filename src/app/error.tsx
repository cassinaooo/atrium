"use client";

export default function ErrorBoundary({ unstable_retry }: { unstable_retry: () => void }) {
  return (
    <div className="empty" style={{ paddingTop: 100 }}>
      <div className="glyph">!</div>
      <p style={{ marginTop: 10 }}>Something went wrong on this page.</p>
      <button className="btn btn-brass" style={{ marginTop: 16 }} onClick={() => unstable_retry()}>
        Try again
      </button>
    </div>
  );
}
