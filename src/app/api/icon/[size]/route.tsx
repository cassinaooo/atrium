import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ size: string }> }
) {
  const { size: sizeStr } = await params;
  const size = sizeStr === "512" ? 512 : 192;
  const fontSize = size === 512 ? 280 : 110;

  return new ImageResponse(
    (
      <div
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          background: "#2563eb",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "white",
          fontSize: `${fontSize}px`,
          fontWeight: "bold",
          fontFamily: "sans-serif",
        }}
      >
        R
      </div>
    ),
    { width: size, height: size }
  );
}
