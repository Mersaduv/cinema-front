"use client";

import Image from "next/image";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  claimRemoteSession,
  createCommand,
  sendRemoteCommand,
} from "../lib/remote/api";
import { screenFromRemotePath } from "../lib/remote/protocol";
import { RemoteTransport, syncRemoteUrl } from "../lib/remote/transport";

type ConnState =
  | "idle"
  | "claiming"
  | "connected"
  | "error"
  | "disconnected";

type PadMode = "dpad" | "touch";
type Dir = "up" | "down" | "left" | "right";

function readTicketFromHash(): string {
  if (typeof window === "undefined") return "";
  const fragment = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(fragment.includes("=") ? fragment : "");
  return params.get("ticket") || "";
}

function readCodeFromQuery(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("code") || "";
}

function extractPairingFromText(raw: string): { ticket?: string; code?: string } {
  const text = raw.trim();
  if (!text) return {};

  try {
    const url = new URL(text);
    const code = url.searchParams.get("code") || undefined;
    const hash = url.hash.replace(/^#/, "");
    const hashParams = new URLSearchParams(hash.includes("=") ? hash : "");
    const ticket =
      hashParams.get("ticket") || url.searchParams.get("ticket") || undefined;
    if (ticket || code) return { ticket: ticket || undefined, code: code || undefined };
  } catch {
    // not a URL
  }

  const digits = text.replace(/\D/g, "");
  if (digits.length === 6) return { code: digits };
  if (text.length >= 16 && !/\s/.test(text)) return { ticket: text };
  return {};
}

function onlyDigits(value: string): string {
  return value.replace(/\D/g, "").slice(0, 6);
}

function screenTitle(screen: string): string {
  const map: Record<string, string> = {
    home: "خانه",
    movies: "فیلم‌ها",
    series: "سریال‌ها",
    channels: "کانال‌ها",
    live: "کانال‌ها",
    search: "جستجو",
    settings: "تنظیمات",
    profile: "حساب",
    collections: "کالکشن‌ها",
    history: "پخش‌شده",
    player: "پخش",
    movie_details: "جزئیات",
    series_details: "جزئیات",
    category: "دسته‌ها",
  };
  return map[screen] || screen || "خانه";
}

export default function RemotePage() {
  const [code, setCode] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [remoteToken, setRemoteToken] = useState<string | null>(null);
  const [status, setStatus] = useState<ConnState>("idle");
  const [message, setMessage] = useState("");
  const [scanning, setScanning] = useState(false);
  const [padMode, setPadMode] = useState<PadMode>("dpad");
  const [activeDir, setActiveDir] = useState<Dir | null>(null);
  const digitRefs = useRef<Array<HTMLInputElement | null>>([]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const claimLockRef = useRef(false);
  const transportRef = useRef<RemoteTransport | null>(null);
  const [screenLabel, setScreenLabel] = useState("خانه");

  const connected = status === "connected" && !!sessionId && !!remoteToken;

  const digits = useMemo(() => {
    const padded = onlyDigits(code).padEnd(6, " ");
    return padded.slice(0, 6).split("");
  }, [code]);

  const stopScanner = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setScanning(false);
  }, []);

  const claimWith = useCallback(
    async (input: { code?: string; ticket?: string }) => {
      if (claimLockRef.current) return;
      claimLockRef.current = true;
      setStatus("claiming");
      setMessage("");
      try {
        const claimed = await claimRemoteSession(input);
        setSessionId(claimed.sessionId);
        setRemoteToken(claimed.remoteToken);
        setStatus("connected");
        setMessage("");
        const initialScreen =
          typeof window !== "undefined"
            ? screenFromRemotePath(window.location.pathname)
            : "home";
        const screen = initialScreen === "remote" ? "home" : initialScreen;
        syncRemoteUrl(screen);
        setScreenLabel(screenTitle(screen));
        stopScanner();

        transportRef.current?.disconnect();
        const transport = new RemoteTransport(
          claimed.sessionId,
          claimed.remoteToken,
          {
            onScreenState: (next) => {
              syncRemoteUrl(next);
              setScreenLabel(screenTitle(next));
            },
          },
        );
        transportRef.current = transport;
        void transport.connect().catch(() => undefined);
        transport.sendLegacy("remote.media", { action: "ping" });
      } catch (error) {
        setStatus("error");
        setMessage(error instanceof Error ? error.message : "خطای اتصال");
      } finally {
        claimLockRef.current = false;
      }
    },
    [stopScanner],
  );

  useEffect(() => {
    const ticket = readTicketFromHash();
    const queryCode = onlyDigits(readCodeFromQuery());
    if (queryCode) setCode(queryCode);

    if (ticket) {
      void claimWith({ ticket });
    } else if (queryCode.length === 6) {
      window.setTimeout(() => digitRefs.current[5]?.focus(), 50);
    } else {
      window.setTimeout(() => digitRefs.current[0]?.focus(), 50);
    }

    return () => {
      stopScanner();
    };
  }, [claimWith, stopScanner]);

  const claimManual = async () => {
    const next = onlyDigits(code);
    if (next.length !== 6) {
      setMessage("کد باید ۶ رقم باشد.");
      digitRefs.current[Math.min(next.length, 5)]?.focus();
      return;
    }
    await claimWith({ code: next });
  };

  const startScanner = async () => {
    setMessage("");
    stopScanner();

    const Detector = (
      window as Window & {
        BarcodeDetector?: new (options?: { formats: string[] }) => {
          detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue: string }>>;
        };
      }
    ).BarcodeDetector;

    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      setMessage(
        "اسکنر QR در این مرورگر در دسترس نیست. کد ۶ رقمی را دستی وارد کنید.",
      );
      digitRefs.current[0]?.focus();
      return;
    }

    try {
      setScanning(true);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;

      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });

      const video = videoRef.current;
      if (!video) {
        stopScanner();
        setMessage("راه‌اندازی دوربین ناموفق بود. کد را دستی وارد کنید.");
        return;
      }
      video.srcObject = stream;
      await video.play();

      const detector = new Detector({ formats: ["qr_code"] });
      scanTimerRef.current = window.setInterval(() => {
        void (async () => {
          if (!videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const raw = codes[0]?.rawValue;
            if (!raw) return;
            const parsed = extractPairingFromText(raw);
            if (parsed.ticket) {
              stopScanner();
              await claimWith({ ticket: parsed.ticket });
              return;
            }
            if (parsed.code) {
              setCode(parsed.code);
              stopScanner();
              await claimWith({ code: parsed.code });
            }
          } catch {
            // keep scanning
          }
        })();
      }, 700);
    } catch {
      stopScanner();
      setMessage("دسترسی به دوربین ممکن نشد. کد را دستی وارد کنید.");
      digitRefs.current[0]?.focus();
    }
  };

  const dispatch = (
    type: "remote.key" | "remote.navigate" | "remote.text" | "remote.media",
    payload: Record<string, unknown>,
  ) => {
    if (!sessionId || !remoteToken) return;
    if (type === "remote.navigate" && payload.destination) {
      const screen = String(payload.destination);
      syncRemoteUrl(screen);
      setScreenLabel(screenTitle(screen));
    }
    if (type === "remote.key" && String(payload.key).toUpperCase() === "HOME") {
      syncRemoteUrl("home");
      setScreenLabel(screenTitle("home"));
    }
    const transport = transportRef.current;
    if (transport) {
      transport.sendLegacy(type, payload);
      return;
    }
    void sendRemoteCommand(
      sessionId,
      remoteToken,
      createCommand(type, payload),
    ).catch((error) => {
      setMessage(error instanceof Error ? error.message : "ارسال ناموفق");
    });
  };

  const sendDir = useCallback((dir: Dir) => {
    transportRef.current?.sendHot(dir);
  }, []);

  const sendOk = useCallback(() => {
    transportRef.current?.sendHot("ok");
  }, []);

  const disconnect = () => {
    transportRef.current?.disconnect();
    transportRef.current = null;
    setSessionId(null);
    setRemoteToken(null);
    setStatus("disconnected");
    setMessage("ریموت قطع شد");
  };

  useEffect(() => {
    return () => {
      transportRef.current?.disconnect();
      transportRef.current = null;
    };
  }, []);

  const setDigitAt = (index: number, raw: string) => {
    const char = onlyDigits(raw).slice(-1);
    const current = onlyDigits(code).padEnd(6, " ").split("");
    current[index] = char || " ";
    const next = current.join("").replace(/\s/g, "");
    setCode(next);
    if (char && index < 5) {
      digitRefs.current[index + 1]?.focus();
    }
  };

  const onDigitKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace") {
      event.preventDefault();
      const current = onlyDigits(code);
      if (current[index]) {
        const chars = current.padEnd(6, " ").split("");
        chars[index] = " ";
        setCode(chars.join("").replace(/\s/g, ""));
      } else if (index > 0) {
        const chars = current.padEnd(6, " ").split("");
        chars[index - 1] = " ";
        setCode(chars.join("").replace(/\s/g, ""));
        digitRefs.current[index - 1]?.focus();
      }
      return;
    }
    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      digitRefs.current[index - 1]?.focus();
    }
    if (event.key === "ArrowRight" && index < 5) {
      event.preventDefault();
      digitRefs.current[index + 1]?.focus();
    }
    if (event.key === "Enter") {
      event.preventDefault();
      void claimManual();
    }
  };

  const onPasteDigits = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text");
    const parsed = extractPairingFromText(text);
    if (parsed.code) {
      event.preventDefault();
      setCode(parsed.code);
      digitRefs.current[5]?.focus();
    }
  };

  return (
    <div
      className="min-h-[100svh] bg-[#1a1a1a] text-white supports-[height:100dvh]:min-h-[100dvh]"
      dir="rtl"
    >
      <div className="mx-auto flex min-h-[100svh] w-full max-w-[28rem] flex-col px-5 pb-8 pt-5 supports-[height:100dvh]:min-h-[100dvh]">
        {!connected ? (
          <section className="flex flex-1 flex-col items-center justify-center gap-5">
            <h1 className="sr-only">اتصال ریموت مجازی</h1>

            <div className="relative w-full max-w-sm overflow-hidden rounded-2xl bg-[#141414]">
              <div className="pointer-events-none absolute inset-3 border border-transparent">
                <span className="absolute left-0 top-0 h-8 w-8 border-l-2 border-t-2 border-white" />
                <span className="absolute right-0 top-0 h-8 w-8 border-r-2 border-t-2 border-white" />
                <span className="absolute bottom-0 left-0 h-8 w-8 border-b-2 border-l-2 border-white" />
                <span className="absolute bottom-0 right-0 h-8 w-8 border-b-2 border-r-2 border-white" />
              </div>

              {scanning ? (
                <video
                  ref={videoRef}
                  className="aspect-[4/3] w-full object-cover"
                  muted
                  playsInline
                />
              ) : (
                <div className="flex aspect-[4/3] w-full items-center justify-center">
                  <button
                    type="button"
                    onClick={() => void startScanner()}
                    className="rounded-xl bg-[#2a2a2a] px-6 py-3 text-base font-semibold text-white"
                  >
                    اسکن QR کد
                  </button>
                </div>
              )}

              {scanning ? (
                <button
                  type="button"
                  onClick={stopScanner}
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-sm"
                >
                  توقف اسکن
                </button>
              ) : null}
            </div>

            <div className="text-sm text-white/70">یا</div>

            <p className="text-center text-sm text-white/80">
              کد ۶ رقمی را از تلویزیون خود اینجا وارد کنید.
            </p>

            <div
              className="flex w-full max-w-sm justify-center gap-2 rounded-2xl bg-[#1f1f1f] px-4 py-5"
              dir="ltr"
            >
              {digits.map((digit, index) => {
                const filled = digit.trim() !== "";
                const active = onlyDigits(code).length === index;
                return (
                  <input
                    key={index}
                    ref={(el) => {
                      digitRefs.current[index] = el;
                    }}
                    inputMode="numeric"
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    maxLength={1}
                    value={filled ? digit : ""}
                    onChange={(event) => setDigitAt(index, event.target.value)}
                    onKeyDown={(event) => onDigitKeyDown(index, event)}
                    onPaste={onPasteDigits}
                    onFocus={(event) => event.currentTarget.select()}
                    aria-label={`رقم ${index + 1}`}
                    className={`h-12 w-10 border-b-2 bg-transparent text-center text-2xl font-bold outline-none ${
                      active ? "border-[#e11d48]" : "border-white/35"
                    }`}
                  />
                );
              })}
            </div>

            <button
              type="button"
              disabled={onlyDigits(code).length !== 6 || status === "claiming"}
              onClick={() => void claimManual()}
              className="w-full max-w-sm rounded-2xl bg-[#e11d48] px-4 py-4 text-base font-bold text-white transition hover:bg-[#be123c] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {status === "claiming" ? "در حال اتصال…" : "اتصال"}
            </button>

            {message ? (
              <p className="text-center text-sm text-rose-300">{message}</p>
            ) : (
              <p className="text-center text-xs text-white/45">
                اگر دوربین کار نکرد، همان کد تلویزیون را دستی وارد کنید.
              </p>
            )}

            <Link href="/" className="mt-2 text-[#e11d48]">
              بازگشت به سینما
            </Link>
          </section>
        ) : (
          <section className="flex flex-1 flex-col">
            {/* Top chrome */}
            <header className="mb-6 flex items-center justify-between">
              <RoundIconButton
                ariaLabel="قطع اتصال"
                tone="danger"
                onPress={disconnect}
              >
                <UnlinkIcon />
              </RoundIconButton>
              <h1 className="text-lg font-normal text-neutral-300">{screenLabel}</h1>
              <RoundIconButton
                ariaLabel="جستجو"
                onPress={() =>
                  dispatch("remote.navigate", { destination: "search" })
                }
              >
                <SearchIcon />
              </RoundIconButton>
            </header>

            <div className="mb-5 flex flex-col items-center gap-1">
              <span className="text-sm text-neutral-400">بازگشت به</span>
              <Link href="/" className="inline-flex items-center" aria-label="سینما">
                <Image
                  src="/images/cinema_logo.png"
                  alt="سینما"
                  width={120}
                  height={34}
                  className="h-8 w-auto object-contain"
                  priority
                />
              </Link>
            </div>

            {/* Mode toggle */}
            <div className="mb-8 flex justify-center">
              <div className="flex items-center gap-1 rounded-full bg-[#2a2a2a] p-1.5">
                <ModeChip
                  active={padMode === "dpad"}
                  ariaLabel="حالت دکمه‌ها"
                  onPress={() => setPadMode("dpad")}
                >
                  <DpadModeIcon />
                </ModeChip>
                <ModeChip
                  active={padMode === "touch"}
                  ariaLabel="حالت لمسی"
                  onPress={() => setPadMode("touch")}
                >
                  <TouchModeIcon />
                </ModeChip>
              </div>
            </div>

            {/* D-pad / touch pad */}
            <div className="mb-8 flex flex-1 items-center justify-center">
              {padMode === "dpad" ? (
                <CircularDpad
                  activeDir={activeDir}
                  onDir={(dir) => {
                    setActiveDir(dir);
                    sendDir(dir);
                  }}
                  onDirEnd={() => setActiveDir(null)}
                  onOk={sendOk}
                />
              ) : (
                <TouchPad
                  activeDir={activeDir}
                  onDir={(dir) => {
                    setActiveDir(dir);
                    sendDir(dir);
                  }}
                  onDirEnd={() => setActiveDir(null)}
                  onOk={sendOk}
                />
              )}
            </div>

            {/* Home / Back / Play */}
            <div className="mb-8 flex items-center justify-center gap-4" dir="ltr">
              <RoundIconButton
                ariaLabel="خانه"
                size="md"
                onPress={() => dispatch("remote.key", { key: "HOME", action: "down" })}
              >
                <HomeIcon />
              </RoundIconButton>
              <PillButton
                ariaLabel="بازگشت"
                onPress={() => dispatch("remote.key", { key: "BACK", action: "down" })}
              >
                <BackArrowIcon />
              </PillButton>
              <RoundIconButton
                ariaLabel="پخش"
                size="md"
                onPress={() => dispatch("remote.media", { action: "toggle" })}
              >
                <PlayIcon />
              </RoundIconButton>
            </div>

            {/* Bottom shortcuts */}
            <div className="mt-auto flex items-center justify-center gap-3">
              <ShortcutPill
                label="کانال‌ها"
                onPress={() =>
                  dispatch("remote.navigate", { destination: "channels" })
                }
              />
              <ShortcutPill
                label="سریال‌ها"
                onPress={() =>
                  dispatch("remote.navigate", { destination: "series" })
                }
              />
              <ShortcutPill
                label="فیلم‌ها"
                onPress={() =>
                  dispatch("remote.navigate", { destination: "movies" })
                }
              />
            </div>

            {message ? (
              <p className="mt-4 text-center text-xs text-rose-300">{message}</p>
            ) : null}
          </section>
        )}
      </div>
    </div>
  );
}

/* ─── Pad components ─── */

function CircularDpad({
  activeDir,
  onDir,
  onDirEnd,
  onOk,
}: {
  activeDir: Dir | null;
  onDir: (dir: Dir) => void;
  onDirEnd: () => void;
  onOk: () => void;
}) {
  return (
    <div
      className="relative h-[17.5rem] w-[17.5rem] touch-none select-none rounded-full bg-gradient-to-b from-[#2c2c2c] to-[#1f1f1f] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_10px_28px_rgba(0,0,0,0.45)]"
      dir="ltr"
    >
      <div className="absolute inset-[1.35rem] rounded-full bg-gradient-to-b from-[#242424] to-[#171717] shadow-[inset_0_2px_8px_rgba(0,0,0,0.45)]" />

      <DirZone
        dir="up"
        active={activeDir === "up"}
        className="absolute inset-x-[22%] top-0 h-[34%]"
        onDir={onDir}
        onDirEnd={onDirEnd}
      >
        <ChevronUp className={chevClass(activeDir === "up")} />
      </DirZone>
      <DirZone
        dir="down"
        active={activeDir === "down"}
        className="absolute inset-x-[22%] bottom-0 h-[34%]"
        onDir={onDir}
        onDirEnd={onDirEnd}
      >
        <ChevronDown className={chevClass(activeDir === "down")} />
      </DirZone>
      <DirZone
        dir="left"
        active={activeDir === "left"}
        className="absolute inset-y-[22%] left-0 w-[34%]"
        onDir={onDir}
        onDirEnd={onDirEnd}
      >
        <ChevronLeft className={chevClass(activeDir === "left")} />
      </DirZone>
      <DirZone
        dir="right"
        active={activeDir === "right"}
        className="absolute inset-y-[22%] right-0 w-[34%]"
        onDir={onDir}
        onDirEnd={onDirEnd}
      >
        <ChevronRight className={chevClass(activeDir === "right")} />
      </DirZone>

      <PressButton
        ariaLabel="OK"
        onPress={onOk}
        className="absolute left-1/2 top-1/2 z-10 flex h-[5.25rem] w-[5.25rem] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-gradient-to-b from-[#323232] to-[#1c1c1c] text-xl font-medium tracking-wide text-white shadow-[inset_0_2px_0.5px_rgba(255,255,255,0.16),inset_0_-1px_0.5px_rgba(0,0,0,0.2),0_4px_14px_rgba(0,0,0,0.35)] active:from-[#1c1c1c] active:to-[#323232]"
      >
        OK
      </PressButton>
    </div>
  );
}

function TouchPad({
  activeDir,
  onDir,
  onDirEnd,
  onOk,
}: {
  activeDir: Dir | null;
  onDir: (dir: Dir) => void;
  onDirEnd: () => void;
  onOk: () => void;
}) {
  const state = useRef({
    pointerId: null as number | null,
    startX: 0,
    startY: 0,
    hasMoved: false,
    direction: null as Dir | null,
  });
  const repeatRef = useRef<number | null>(null);

  const clearRepeat = () => {
    if (repeatRef.current !== null) {
      window.clearInterval(repeatRef.current);
      repeatRef.current = null;
    }
  };

  const startRepeat = (dir: Dir) => {
    clearRepeat();
    onDir(dir);
    repeatRef.current = window.setInterval(() => onDir(dir), 120);
  };

  const onDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    state.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      hasMoved: false,
      direction: null,
    };
  };

  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (s.pointerId !== event.pointerId) return;
    const dx = event.clientX - s.startX;
    const dy = event.clientY - s.startY;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (Math.max(ax, ay) < 14) return;
    s.hasMoved = true;
    const dir: Dir = ax > ay ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
    if (s.direction !== dir || repeatRef.current === null) {
      s.direction = dir;
      startRepeat(dir);
    }
  };

  const onUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (s.pointerId !== event.pointerId) return;
    const wasTap = !s.hasMoved;
    clearRepeat();
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore
    }
    state.current = {
      pointerId: null,
      startX: 0,
      startY: 0,
      hasMoved: false,
      direction: null,
    };
    onDirEnd();
    if (wasTap) onOk();
  };

  return (
    <div
      className="relative h-[17.5rem] w-[17.5rem] touch-none select-none rounded-full bg-gradient-to-b from-[#2c2c2c] to-[#1f1f1f] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_10px_28px_rgba(0,0,0,0.45)]"
      dir="ltr"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="pointer-events-none absolute inset-[1.35rem] rounded-full bg-gradient-to-b from-[#242424] to-[#171717]" />
      <div
        className={`pointer-events-none absolute left-1/2 top-1/2 z-10 flex h-[5.25rem] w-[5.25rem] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-gradient-to-b from-[#323232] to-[#1c1c1c] text-xl font-medium text-white shadow-[inset_0_2px_0.5px_rgba(255,255,255,0.16)] transition-transform duration-150 ${
          activeDir === "up"
            ? "-translate-y-[calc(50%+28px)]"
            : activeDir === "down"
              ? "-translate-y-[calc(50%-28px)]"
              : activeDir === "left"
                ? "-translate-x-[calc(50%+28px)] -translate-y-1/2"
                : activeDir === "right"
                  ? "-translate-x-[calc(50%-28px)] -translate-y-1/2"
                  : ""
        }`}
      >
        OK
      </div>
    </div>
  );
}

function DirZone({
  dir,
  active,
  className,
  onDir,
  onDirEnd,
  children,
}: {
  dir: Dir;
  active: boolean;
  className: string;
  onDir: (dir: Dir) => void;
  onDirEnd: () => void;
  children: ReactNode;
}) {
  const repeatRef = useRef<number | null>(null);

  const clear = () => {
    if (repeatRef.current !== null) {
      window.clearInterval(repeatRef.current);
      repeatRef.current = null;
    }
  };

  const start = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    onDir(dir);
    clear();
    // movie.af hold cadence
    repeatRef.current = window.setInterval(() => onDir(dir), 120);
  };

  const end = (event: ReactPointerEvent<HTMLButtonElement>) => {
    clear();
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore
    }
    onDirEnd();
  };

  return (
    <button
      type="button"
      data-direction={dir}
      data-active={active ? "true" : "false"}
      aria-label={dir}
      onPointerDown={start}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") end(e);
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={`z-[1] flex touch-none items-center justify-center text-transparent ${className}`}
    >
      {children}
    </button>
  );
}

function PressButton({
  children,
  onPress,
  className,
  ariaLabel,
}: {
  children: ReactNode;
  onPress: () => void;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        onPress();
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={`touch-manipulation select-none ${className || ""}`}
    >
      {children}
    </button>
  );
}

function RoundIconButton({
  children,
  onPress,
  ariaLabel,
  tone = "neutral",
  size = "lg",
}: {
  children: ReactNode;
  onPress: () => void;
  ariaLabel: string;
  tone?: "neutral" | "danger";
  size?: "lg" | "md";
}) {
  const dim = size === "lg" ? "h-[3.75rem] w-[3.75rem]" : "h-14 w-14";
  const toneClass =
    tone === "danger"
      ? "bg-[#7f1d1d]/bg-[#40404099]"
      : "bg-[#40404099] hover:bg-[#4040407A] active:bg-neutral-600";
  return (
    <PressButton
      ariaLabel={ariaLabel}
      onPress={onPress}
      className={`flex ${dim} items-center justify-center rounded-full text-white/85 backdrop-blur-[4px] transition-all duration-200 ${toneClass}`}
    >
      {children}
    </PressButton>
  );
}

function PillButton({
  children,
  onPress,
  ariaLabel,
}: {
  children: ReactNode;
  onPress: () => void;
  ariaLabel: string;
}) {
  return (
    <PressButton
      ariaLabel={ariaLabel}
      onPress={onPress}
      className="flex h-14 min-w-[7.5rem] items-center justify-center rounded-full bg-[#40404099] px-8 text-white/85 backdrop-blur-[4px] transition-all duration-200 hover:bg-[#4040407A] active:bg-neutral-600"
    >
      {children}
    </PressButton>
  );
}

function ShortcutPill({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  return (
    <PressButton
      onPress={onPress}
      className="flex h-14 flex-1 items-center justify-center rounded-full bg-[#40404099] px-3 text-base font-normal text-white/80 backdrop-blur-[4px] transition-all duration-200 hover:bg-[#4040407A] active:bg-neutral-600"
    >
      {label}
    </PressButton>
  );
}

function ModeChip({
  children,
  active,
  onPress,
  ariaLabel,
}: {
  children: ReactNode;
  active: boolean;
  onPress: () => void;
  ariaLabel: string;
}) {
  return (
    <PressButton
      ariaLabel={ariaLabel}
      onPress={onPress}
      className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
        active ? "bg-[#3a3a3a] text-white" : "bg-transparent text-white/45"
      }`}
    >
      {children}
    </PressButton>
  );
}

function chevClass(active: boolean): string {
  return `size-8 text-neutral-500 transition-all duration-150 ${
    active ? "size-10 text-neutral-50" : "group-hover:text-neutral-50"
  }`;
}

/* ─── Icons ─── */

function UnlinkIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M8.5 15.5 6 18a3.5 3.5 0 0 1-5-5l2.2-2.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="m15.5 8.5 2.5-2.5a3.5 3.5 0 0 1 5 5L21 13"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path d="M8 12h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="m18 6 3-3M3 21l3-3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="1.8" />
      <path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function HomeIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BackArrowIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M14 6 8 12l6 6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="20" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M8 5.5v13l11-6.5L8 5.5Z" />
    </svg>
  );
}

function DpadModeIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M12 3v6M12 15v6M3 12h6M15 12h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" />
    </svg>
  );
}

function TouchModeIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="4" y="5" width="16" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 9h8M8 12h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ChevronUp({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="m6 14 6-6 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronDown({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="m6 10 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronLeft({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="m14 6-6 6 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronRight({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="m10 6 6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
