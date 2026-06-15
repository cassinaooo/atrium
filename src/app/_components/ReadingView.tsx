"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useStore } from "@/proto/mock/store";
import { usePlayer, type Track } from "@/proto/mock/player";
import { renderMarkdown, wrapSentences, sentenceWeights, type WrappedParagraph } from "@/proto/mock/markdown";
import { readingMarkdown } from "@/proto/mock/content";
import { refineStream } from "@/proto/mock/refine";
import { useUI } from "./UIProvider";
import { Back, Dots, Play, Pause, Sparkle, Share, ArchiveDown, Trash, Pencil, Check, Clock } from "./icons";
import { fmtListen } from "./util";
import { brand } from "./brand";
import { MiniPlayer } from "./MiniPlayer";

export function ReadingView({ id }: { id: string }) {
  const store = useStore();
  const player = usePlayer();
  const ui = useUI();
  const router = useRouter();
  const sp = useSearchParams();
  const item = store.getItem(id);

  const proseRef = useRef<HTMLDivElement>(null);
  const parasRef = useRef<WrappedParagraph[]>([]);
  const lastHi = useRef<{ p: number; s: number }>({ p: -1, s: -1 });
  const [menu, setMenu] = useState(false);

  // refine state
  const [refineOpen, setRefineOpen] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [refinePhase, setRefinePhase] = useState<"idle" | "streaming" | "applying" | "done">("idle");
  const [stream, setStream] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  // strip a leading H1 — the title is already shown in the header above the prose
  const md = item ? readingMarkdown(item).replace(/^\s*#\s+.*\n+/, "") : "";
  const wantPlay = sp.get("play") === "1";

  // Render markdown, wrap sentences, build the listening track.
  useEffect(() => {
    const el = proseRef.current;
    if (!el || !item) return;
    el.innerHTML = renderMarkdown(md);
    const paras = wrapSentences(el);
    parasRef.current = paras;
    lastHi.current = { p: -1, s: -1 };

    const track: Track = {
      itemId: id,
      title: item.title,
      paragraphs: paras.map((p) => ({ durationSec: p.durationSec, weights: sentenceWeights(p) })),
    };
    if (player.track?.itemId !== id) {
      player.load(track, { autoplay: wantPlay });
    } else if (wantPlay && !player.isPlaying) {
      player.play();
    }
    const seg = sp.get("seg");
    if (seg != null) player.goTo(Number(seg)); // deterministic deep-link for demos/screenshots
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, md]);

  // Drive the highlight + follow-scroll from the player clock.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const unsub = player.subscribe((s) => {
      const paras = parasRef.current;
      const el = proseRef.current;
      // (this view owns parasRef for `id`; it unsubscribes on unmount, so frames
      // here always pertain to this item — no stale track check needed)
      if (!el || !paras.length) return;

      el.classList.toggle("is-listening", s.isPlaying || s.time > 0);
      if (lastHi.current.p === s.index && lastHi.current.s === s.sentence) return;

      // clear old
      const prev = paras[lastHi.current.p];
      if (prev) {
        prev.el.classList.remove("para-active");
        prev.sentences[lastHi.current.s]?.classList.remove("is-active");
      }
      const cur = paras[s.index];
      if (cur) {
        cur.el.classList.add("para-active");
        const active = cur.sentences[s.sentence];
        active?.classList.add("is-active");
        if (active) {
          const rect = active.getBoundingClientRect();
          const target = window.scrollY + rect.top - window.innerHeight * 0.3;
          window.scrollTo({ top: target, behavior: reduce ? "auto" : "smooth" });
        }
      }
      lastHi.current = { p: s.index, s: s.sentence };
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!item) {
    return (
      <div className="screen">
        <div className="content" style={{ textAlign: "center", paddingTop: 80 }}>
          Not found. <Link href="/" className="prose"><a>Back to shelf</a></Link>
        </div>
      </div>
    );
  }

  const isThis = player.track?.itemId === id;
  const playing = isThis && player.isPlaying;

  const startRefine = async () => {
    setRefinePhase("streaming");
    setStream("");
    abortRef.current = new AbortController();
    const source = item.type === "text" ? item.bodyMarkdown || "" : readingMarkdown(item);
    await refineStream(source, instructions, {
      signal: abortRef.current.signal,
      onChunk: (d) => setStream((s) => s + d),
      onDone: async (full) => {
        setRefinePhase("applying");
        await store.applyRefine(id, full);
        setRefinePhase("done");
        setTimeout(() => {
          setRefineOpen(false);
          setRefinePhase("idle");
        }, 900);
      },
    });
  };

  const onArchive = async () => {
    setMenu(false);
    await store.archiveItem(id);
    router.push("/");
  };
  const onDelete = async () => {
    setMenu(false);
    const ok = await ui.confirm({
      title: "Delete for good?",
      body: "This permanently removes it from your library.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (ok) {
      await store.deleteItem(id);
      router.push("/");
    }
  };

  return (
    <div className="screen">
      <header className="masthead read-head">
        <button className="icon-btn" onClick={() => router.back()} aria-label="Back">
          <Back className="" />
        </button>
        <span className="wordmark" style={{ fontSize: 13 }}>
          {item.type === "link" ? brand.termArticle : brand.termText}
        </span>
        <div style={{ position: "relative" }}>
          <button className="icon-btn" onClick={() => setMenu((m) => !m)} aria-label="More">
            <Dots className="" />
          </button>
          {menu && (
            <>
              <div style={{ position: "fixed", inset: 0, zIndex: 49 }} onClick={() => setMenu(false)} />
              <div className="menu">
                <button onClick={() => { setMenu(false); ui.openShare(item); }}>
                  <Share className="" /> Share
                </button>
                {item.type === "text" && (
                  <>
                    <div className="sep" />
                    <button onClick={() => router.push(`/read/${id}/edit`)}>
                      <Pencil className="" /> Edit
                    </button>
                  </>
                )}
                <div className="sep" />
                <button onClick={onArchive}>
                  <ArchiveDown className="" /> Archive
                </button>
                <div className="sep" />
                <button className="danger" onClick={onDelete}>
                  <Trash className="" /> Delete
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      <main className="content" style={{ paddingBottom: 220 }}>
        <h1 className="read-title">{item.title}</h1>
        <div className="read-meta">
          {item.type === "link" && item.host && (
            <>
              <span>{item.host}</span>
              <span className="dot" />
            </>
          )}
          <Clock className="" />
          <span>{fmtListen(item.durationSec)}</span>
          {item.refinedMarkdown && (
            <>
              <span className="dot" />
              <span style={{ color: "var(--accent)" }}>refined for reading</span>
            </>
          )}
        </div>

        <div className="read-actions">
          <button className="btn btn-brass btn-lg" onClick={() => (playing ? player.pause() : player.play())}>
            {playing ? <Pause className="" /> : <Play className="" />}
            {playing ? "Pause" : isThis && player.time > 0 ? "Resume" : "Listen"}
          </button>
          <button className="btn btn-ghost btn-lg" onClick={() => setRefineOpen((o) => !o)}>
            <Sparkle className="" /> Refine
          </button>
        </div>

        {item.refinedMarkdown && !refineOpen && (
          <button
            onClick={() => store.revertRefine(id)}
            style={{ fontSize: 13, color: "var(--accent)", marginTop: 4 }}
          >
            ↺ Revert to the original text
          </button>
        )}

        {refineOpen && (
          <div className="refine">
            {refinePhase === "idle" && (
              <>
                <div className="sheet-title" style={{ fontSize: 16 }}>
                  Refine for reading aloud
                </div>
                <p style={{ color: "var(--muted)", fontSize: 13, margin: "4px 0 12px" }}>
                  Tidies pasted text for the ear — repairs broken words, narrates code, drops page
                  clutter — while keeping the author’s words.
                </p>
                <textarea
                  className="field"
                  rows={2}
                  placeholder="Optional: anything specific? (e.g. “shorten the intro”)"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                />
                <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                  <button className="btn btn-brass" onClick={startRefine}>
                    <Sparkle className="" /> Refine
                  </button>
                  <button className="btn btn-ghost" onClick={() => setRefineOpen(false)}>
                    Cancel
                  </button>
                </div>
              </>
            )}
            {(refinePhase === "streaming" || refinePhase === "applying") && (
              <>
                <div className="label" style={{ marginBottom: 8 }}>
                  {refinePhase === "applying" ? "Saving…" : "Refining…"}
                </div>
                <div className="refine-stream">
                  {stream}
                  {refinePhase === "streaming" && <span className="shimmer" />}
                </div>
              </>
            )}
            {refinePhase === "done" && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--accent)" }}>
                <Check className="" /> Refined and saved.
              </div>
            )}
          </div>
        )}

        <div className="rule-flourish">{brand.flourish}</div>

        <div className="prose" ref={proseRef} />
      </main>
      <MiniPlayer />
    </div>
  );
}
