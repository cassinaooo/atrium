import { NextResponse } from "next/server";
import { fmp4DurationSeconds } from "./fmp4-duration";

// HTTP plumbing for serving TTS audio so iOS Safari's native <audio> can play it.
// iOS can't play a chunked, Content-Length-less *stream* and won't honor the
// immutable cache for it either, so native/iOS clients get a fully BUFFERED
// response with a Content-Length and Range (206) support. MSE/MMS clients
// (fetch + appendBuffer, no Range header) keep streaming.

const AUDIO_CONTENT_TYPE = "audio/mp4";
const AUDIO_CACHE_CONTROL = "private, max-age=31536000, immutable";

// Should this request get a buffered (non-streamed) response? True when the
// native engine asked for it (?buffered=1) or the media element sent a Range
// header (iOS native <audio> always does).
export function wantsBufferedAudio(req: Request): boolean {
  if (req.headers.has("range")) return true;
  return new URL(req.url).searchParams.get("buffered") === "1";
}

// Serve a complete fragmented-MP4 buffer, honoring a Range request with a 206
// slice. The content-addressed ?v= URL means the bytes never change, so it's
// cached hard.
export function bufferedAudioResponse(buf: Buffer, req: Request): Response {
  const total = buf.length;
  const base: Record<string, string> = {
    "Content-Type": AUDIO_CONTENT_TYPE,
    "Cache-Control": AUDIO_CACHE_CONTROL,
    "Accept-Ranges": "bytes",
  };
  // The TRUE clip duration, parsed from the complete fMP4. The gapless engine
  // otherwise guesses a clip's length from buffering progress — which reads far
  // short of the truth and lands sentence-seeks near the paragraph start. With
  // this header the engine uses the exact length for its per-clip duration + seek
  // math. (Always the FULL duration, even on a 206 Range slice.)
  const dur = fmp4DurationSeconds(buf);
  if (dur > 0) base["X-Audio-Duration"] = dur.toFixed(3);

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

// Headers for the streamed (MSE/MMS) fragmented-MP4 response.
export function streamAudioHeaders(): Record<string, string> {
  return { "Content-Type": AUDIO_CONTENT_TYPE, "Cache-Control": AUDIO_CACHE_CONTROL };
}
