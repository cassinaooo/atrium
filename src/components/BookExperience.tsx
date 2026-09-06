"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createAudioEngine, type AudioEngine } from "@/lib/audio-engine";
import type { QueueTrack } from "@/lib/snippet-audio";
import {
  activeSentenceAt,
  clipUrl,
  markersUrl,
  nextPlayerAction,
  type BookLang,
  type BookMarkers,
} from "@/lib/books-audio";
import type { BookManifest } from "@/lib/books";
import BookPageSection from "./BookPageSection";

// The interactive layer of the public book reader: renders the page sections
// and owns the tap-to-listen player.
//
// Semantics (owner-specified, tested in books-player.spec.ts):
// - NO player until a paragraph is tapped; tapping mounts a docked player for
//   that paragraph's LANGUAGE (one visible player; tapping the other column
//   switches language). Pre-rendered clips + markers come from the public
//   bucket — nothing here can trigger paid synthesis.
// - Close unmounts the player and the page stays plain (text selection etc.)
//   for the rest of the session — in-memory state, NOT storage, so a reload
//   re-arms tap-to-listen by design.
// - After the second clip finishes, playback pauses once and a login prompt
//   offers to continue in Atrium (claim link → Inbox); dismissing resumes and
//   never re-prompts.

interface ClipRef {
  page: number;
  para: number;
}

const LANG_LABEL: Record<BookLang, string> = {
  enm: "Original · Middle English",
  pt: "Tradução · português",
};

export default function BookExperience({ book }: { book: BookManifest }) {
  // Queue order = every printed paragraph, book order (same for both langs).
  const clips: ClipRef[] = useMemo(
    () =>
      book.pages.flatMap((p) =>
        p.blank ? [] : p.paragraphs.map((_, i) => ({ page: p.n, para: i })),
      ),
    [book],
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const [closed, setClosed] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [lang, setLang] = useState<BookLang>("enm");
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const [sentIdx, setSentIdx] = useState(0);
  const [markers, setMarkers] = useState<BookMarkers | null>(null);

  const closedRef = useRef(false);
  const mountedRef = useRef(false);
  const langRef = useRef<BookLang>("enm");
  const indexRef = useRef(0);
  const endedRef = useRef(0);
  const promptedRef = useRef(false);
  const pendingStartRef = useRef<{ lang: BookLang; index: number } | null>(null);
  const markersCache = useRef(new Map<string, BookMarkers>());

  const audioBase = book.audioBase;

  const buildTracks = useCallback(
    (l: BookLang): QueueTrack[] =>
      clips.map((c) => ({
        id: `${l}-p${c.page}-${c.para}`,
        title: `p. ${c.page}`,
        url: clipUrl(audioBase!, l, c.page, c.para),
        groupId: l,
      })),
    [clips, audioBase],
  );

  // One boundary = the previous clip finished. Fires for gapless track changes
  // AND the final onEnded, so endedCount counts completed clips either way.
  const handleClipDone = useCallback(() => {
    endedRef.current += 1;
    const action = nextPlayerAction(
      { closed: closedRef.current, mounted: mountedRef.current },
      { type: "ended", endedCount: endedRef.current, prompted: promptedRef.current },
    );
    if (action === "prompt-login") {
      promptedRef.current = true;
      engineRef.current?.pause();
      setPrompt(true);
    }
  }, []);

  // Engine lifecycle: created when the player mounts, torn down on close.
  useEffect(() => {
    if (!mounted || !audioRef.current || engineRef.current) return;
    const engine = createAudioEngine();
    engineRef.current = engine;
    engine.attach(audioRef.current, {
      onTime: (t) => {
        const m = markersCache.current.get(`${langRef.current}:${indexRef.current}`);
        if (m) setSentIdx(activeSentenceAt(m, t));
      },
      onBuffered: () => {},
      onEnded: handleClipDone,
      onPlaying: () => setPaused(false),
      onPaused: () => setPaused(true),
      onError: () => {},
      onTrackChange: (i) => {
        setIndex(i);
        setSentIdx(0);
        handleClipDone();
      },
    });
    const start = pendingStartRef.current;
    if (start) {
      engine.setQueue(buildTracks(start.lang), start.index);
      engine.play();
      pendingStartRef.current = null;
    }
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted]);

  // Marker fetch for the active clip (cached; low-confidence pt markers are
  // used as-is — see books-audio.ts).
  useEffect(() => {
    if (!mounted || !audioBase) return;
    const clip = clips[index];
    if (!clip) return;
    const key = `${lang}:${index}`;
    if (markersCache.current.has(key)) {
      setMarkers(markersCache.current.get(key)!);
      return;
    }
    let alive = true;
    fetch(markersUrl(audioBase, lang, clip.page, clip.para))
      .then((r) => (r.ok ? r.json() : null))
      .then((m: BookMarkers | null) => {
        if (!alive || !m) return;
        markersCache.current.set(key, m);
        setMarkers(m);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [mounted, lang, index, clips, audioBase]);

  // Keep the onTime closure's view of lang/index fresh without re-attaching.
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);
  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  useEffect(() => {
    closedRef.current = closed;
  }, [closed]);
  useEffect(() => {
    mountedRef.current = mounted;
  }, [mounted]);

  const onParagraphTap = useCallback(
    (l: BookLang, pageN: number, paraIdx: number) => {
      if (!audioBase) return; // no pre-rendered audio published — plain page
      const action = nextPlayerAction(
        { closed: closedRef.current, mounted: mountedRef.current },
        { type: "tap" },
      );
      if (action === "ignore") return;
      const qIndex = clips.findIndex((c) => c.page === pageN && c.para === paraIdx);
      if (qIndex < 0) return;
      setLang(l);
      setIndex(qIndex);
      setSentIdx(0);
      setMarkers(null);
      if (action === "mount") {
        pendingStartRef.current = { lang: l, index: qIndex };
        setMounted(true);
        return;
      }
      const engine = engineRef.current;
      if (!engine) return;
      if (l === langRef.current && engine.goTo(qIndex)) {
        engine.play();
      } else {
        engine.setQueue(buildTracks(l), qIndex);
        engine.play();
      }
    },
    [audioBase, buildTracks, clips],
  );

  const closePlayer = useCallback(() => {
    engineRef.current?.stop();
    setMounted(false); // effect cleanup destroys the engine
    setClosed(true);
    setPrompt(false);
  }, []);

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (paused) engine.play();
    else engine.pause();
  }, [paused]);

  const dismissPrompt = useCallback(() => {
    setPrompt(false);
    engineRef.current?.play();
  }, []);

  const current = clips[index];
  const playingMarkers = markers && clips[index] ? markers : null;
  const claimHref =
    book.claimUrl ??
    `/app/login?callbackUrl=${encodeURIComponent("/books/translations/historyes-of-troye")}`;

  return (
    <>
      {book.pages.map((page) => (
        <BookPageSection
          key={page.n}
          page={page}
          imageBase={book.imageBase}
          onParagraphTap={audioBase ? onParagraphTap : undefined}
          playing={
            mounted && current && current.page === page.n
              ? { lang, para: current.para, markers: playingMarkers, sentIdx }
              : null
          }
        />
      ))}

      {mounted ? (
        <div className="book-player" data-testid="book-player">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <audio ref={audioRef} data-testid="book-audio" playsInline preload="auto" />
          <button
            type="button"
            className="book-player-toggle"
            aria-label={paused ? "Tocar" : "Pausar"}
            onClick={togglePlay}
          >
            {paused ? "▶" : "❚❚"}
          </button>
          <div className="book-player-meta">
            <span className="book-player-lang">{LANG_LABEL[lang]}</span>
            <span className="book-player-pos">p. {current?.page}</span>
          </div>
          <button
            type="button"
            className="book-player-close"
            data-testid="book-player-close"
            aria-label="Fechar o player"
            onClick={closePlayer}
          >
            ✕
          </button>
        </div>
      ) : null}

      {prompt ? (
        <div className="book-prompt-scrim" data-testid="book-login-prompt" role="dialog" aria-modal="true">
          <div className="book-prompt">
            <h2>Continue no Atrium</h2>
            <p>
              Gostando da leitura? Entre no Atrium para receber este livro na sua
              caixa de entrada — com áudio, marcação de frase e progresso salvos.
            </p>
            <div className="book-prompt-actions">
              <a className="book-prompt-cta" data-testid="book-login-cta" href={claimHref}>
                Entrar no Atrium
              </a>
              <button
                type="button"
                className="book-prompt-dismiss"
                data-testid="book-login-dismiss"
                onClick={dismissPrompt}
              >
                Continuar ouvindo
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
