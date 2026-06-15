import React from "react";

export function CardSkeleton() {
  return (
    <div className="card" style={{ boxShadow: "none" }}>
      <div className="sk" style={{ width: 58, height: 58, flex: "0 0 58px" }} />
      <div className="card-body">
        <div className="sk" style={{ height: 15, width: "92%" }} />
        <div className="sk" style={{ height: 15, width: "62%", marginTop: 7 }} />
        <div className="sk" style={{ height: 11, width: "44%", marginTop: 11 }} />
      </div>
      <div className="sk" style={{ width: 34, height: 34, flex: "0 0 34px", borderRadius: "50%", alignSelf: "center" }} />
    </div>
  );
}

export function ListSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="list" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <CardSkeleton key={i} />
      ))}
    </div>
  );
}

export function ReadingSkeleton() {
  return (
    <div aria-busy="true">
      <div className="sk" style={{ height: 26, width: "85%", marginTop: 8 }} />
      <div className="sk" style={{ height: 26, width: "55%", marginTop: 8 }} />
      <div className="sk" style={{ height: 12, width: "40%", marginTop: 16 }} />
      <div className="sk" style={{ height: 44, width: 150, marginTop: 18, borderRadius: 3 }} />
      <div style={{ marginTop: 24 }}>
        {[96, 88, 92, 70, 90, 84, 60].map((w, i) => (
          <div key={i} className="sk" style={{ height: 14, width: `${w}%`, marginTop: 12 }} />
        ))}
      </div>
    </div>
  );
}
