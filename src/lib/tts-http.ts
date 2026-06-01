import { NextResponse } from "next/server";

// HTTP plumbing for serving TTS audio in a way iOS Safari's native <audio> can
// play. iOS cannot play our chunked, Content-Length-less *stream* (it errors
// with "Couldn't play") and won't honor the immutable HTTP cache for it either,
// so it re-fetches on every replay. The fix: hand native/iOS clients a fully
// BUFFERED response with a Content-Length and Range (206) support. Android uses
// MSE (fetch + appendBuffer), which has no Range header, so it keeps streaming.

const AUDIO_CACHE_CONTROL = "private, max-age=31536000, immutable";

// Should this request get a buffered (non-streamed) response? True when the
// native engine asked for it (?buffered=1) or the media element sent a Range
// header (iOS always does for <audio>).
export function wantsBufferedAudio(req: Request): boolean {
  if (req.headers.has("range")) return true;
  return new URL(req.url).searchParams.get("buffered") === "1";
}

// Serve a complete MP3 buffer, honoring a Range request with a 206 slice. The
// content-addressed ?v= URL means the bytes never change, so it's cached hard.
export function bufferedAudioResponse(buf: Buffer, req: Request): Response {
  const total = buf.length;
  const base: Record<string, string> = {
    "Content-Type": "audio/mpeg",
    "Cache-Control": AUDIO_CACHE_CONTROL,
    "Accept-Ranges": "bytes",
  };

  const range = req.headers.get("range");
  const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (match) {
    let start = match[1] === "" ? 0 : parseInt(match[1], 10);
    let end = match[2] === "" ? total - 1 : parseInt(match[2], 10);
    if (Number.isNaN(start)) start = 0;
    if (Number.isNaN(end) || end >= total) end = total - 1;

    if (start > end || start >= total) {
      return new NextResponse(null, {
        status: 416,
        headers: { ...base, "Content-Range": `bytes */${total}` },
      });
    }

    const slice = buf.subarray(start, end + 1);
    return new NextResponse(new Uint8Array(slice), {
      status: 206,
      headers: {
        ...base,
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": String(slice.length),
      },
    });
  }

  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: { ...base, "Content-Length": String(total) },
  });
}
