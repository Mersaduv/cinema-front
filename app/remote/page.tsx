"use client";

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

export default function RemotePage() {
  const [code, setCode] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [remoteToken, setRemoteToken] = useState<string | null>(null);
  const [status, setStatus] = useState<ConnState>("idle");
  const [message, setMessage] = useState("");
  const [searchText, setSearchText] = useState("");
  const [scanning, setScanning] = useState(false);
  const digitRefs = useRef<Array<HTMLInputElement | null>>([]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const claimLockRef = useRef(false);
  const transportRef = useRef<RemoteTransport | null>(null);
  const [screenLabel, setScreenLabel] = useState("خانه");

  const connected = status === "connected" && !!sessionId && !!remoteToken;

  const screenTitle = (screen: string): string => {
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
    };
    return map[screen] || screen || "خانه";
  };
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

  const claimWith = useCallback(async (input: { code?: string; ticket?: string }) => {
    if (claimLockRef.current) return;
    claimLockRef.current = true;
    setStatus("claiming");
    setMessage("");
    try {
      const claimed = await claimRemoteSession(input);
      setSessionId(claimed.sessionId);
      setRemoteToken(claimed.remoteToken);
      setStatus("connected");
      setMessage("متصل شد");
      const initialScreen =
        typeof window !== "undefined"
          ? screenFromRemotePath(window.location.pathname)
          : "home";
      syncRemoteUrl(initialScreen === "remote" ? "home" : initialScreen);
      setScreenLabel(screenTitle(initialScreen === "remote" ? "home" : initialScreen));
      stopScanner();

      transportRef.current?.disconnect();
      const transport = new RemoteTransport(claimed.sessionId, claimed.remoteToken, {
        onStatus: (s) => {
          if (s === "open") setMessage("Realtime متصل");
          if (s === "error") setMessage("Realtime قطع — HTTP فعال");
        },
        onScreenState: (screen) => {
          syncRemoteUrl(screen);
          setScreenLabel(screenTitle(screen));
        },
      });
      transportRef.current = transport;
      void transport.connect().catch(() => undefined);

      // Instantly wake the TV — WS + HTTP hello.
      transport.sendLegacy("remote.media", { action: "ping" });
    } catch (error) {
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "خطای اتصال");
    } finally {
      claimLockRef.current = false;
    }
  }, [stopScanner]);

  useEffect(() => {
    const ticket = readTicketFromHash();
    const queryCode = onlyDigits(readCodeFromQuery());
    if (queryCode) setCode(queryCode);

    if (ticket) {
      void claimWith({ ticket });
    } else if (queryCode.length === 6) {
      // Pre-fill only; user taps اتصال to avoid burning rate-limit.
      window.setTimeout(() => digitRefs.current[5]?.focus(), 50);
    } else {
      window.setTimeout(() => digitRefs.current[0]?.focus(), 50);
    }

    return () => {
      stopScanner();
    };
  }, [claimWith, stopScanner]);

  const statusLabel = useMemo(() => {
    switch (status) {
      case "claiming":
        return "در حال اتصال…";
      case "connected":
        return "متصل";
      case "error":
        return "خطا";
      case "disconnected":
        return "قطع شد";
      default:
        return "آماده اتصال";
    }
  }, [status]);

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
    <div className="min-h-screen bg-black text-white" dir="rtl">
      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 py-6">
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
          <>
            <header className="mb-4 flex items-center justify-between">
              <button
                type="button"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[#e11d48]"
                onClick={disconnect}
                aria-label="قطع اتصال"
              >
                ✕
              </button>
              <div className="text-lg font-bold">{screenLabel}</div>
              <button
                type="button"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10"
                onClick={() =>
                  void dispatch("remote.navigate", { destination: "search" })
                }
                aria-label="جستجو"
              >
                ⌕
              </button>
            </header>

            <div className="mb-3 text-center text-sm text-white/70">
              وضعیت: <span className="text-white">{statusLabel}</span>
              {message ? <div className="mt-1 text-rose-300">{message}</div> : null}
            </div>

            {/* movie.af: pointerdown + hold-repeat — not click (click waits for pointerup). */}
            <div
              className="mx-auto mb-6 grid w-[280px] grid-cols-3 grid-rows-3 gap-2"
              dir="ltr"
            >
              <div />
              <PadButton
                label="▲"
                repeatMs={120}
                onPress={() =>
                  dispatch("remote.key", { key: "UP", action: "down" })
                }
              />
              <div />
              <PadButton
                label="◀"
                repeatMs={120}
                onPress={() =>
                  dispatch("remote.key", { key: "LEFT", action: "down" })
                }
              />
              <PadButton
                label="OK"
                primary
                onPress={() =>
                  dispatch("remote.key", { key: "OK", action: "down" })
                }
              />
              <PadButton
                label="▶"
                repeatMs={120}
                onPress={() =>
                  dispatch("remote.key", { key: "RIGHT", action: "down" })
                }
              />
              <div />
              <PadButton
                label="▼"
                repeatMs={120}
                onPress={() =>
                  dispatch("remote.key", { key: "DOWN", action: "down" })
                }
              />
              <div />
            </div>

            <div className="mb-4 grid grid-cols-3 gap-3" dir="ltr">
              <PadButton
                label="خانه"
                onPress={() =>
                  dispatch("remote.key", { key: "HOME", action: "down" })
                }
              />
              <PadButton
                label="بازگشت"
                onPress={() =>
                  dispatch("remote.key", { key: "BACK", action: "down" })
                }
              />
              <PadButton
                label="⏯"
                onPress={() => dispatch("remote.media", { action: "toggle" })}
              />
            </div>

            <div className="mb-6 grid grid-cols-4 gap-2" dir="ltr">
              <PadButton
                label="-10ث"
                onPress={() =>
                  dispatch("remote.media", {
                    action: "seek_backward",
                    seconds: 10,
                  })
                }
              />
              <PadButton
                label="+10ث"
                onPress={() =>
                  dispatch("remote.media", {
                    action: "seek_forward",
                    seconds: 10,
                  })
                }
              />
              <PadButton
                label="🔊-"
                onPress={() =>
                  dispatch("remote.media", { action: "volume_down" })
                }
              />
              <PadButton
                label="🔊+"
                onPress={() =>
                  dispatch("remote.media", { action: "volume_up" })
                }
              />
            </div>

            <div className="mb-4 grid grid-cols-3 gap-2">
              <Shortcut
                label="فیلم‌ها"
                onClick={() =>
                  void dispatch("remote.navigate", { destination: "movies" })
                }
              />
              <Shortcut
                label="سریال‌ها"
                onClick={() =>
                  void dispatch("remote.navigate", { destination: "series" })
                }
              />
              <Shortcut
                label="کانال‌ها"
                onClick={() =>
                  void dispatch("remote.navigate", { destination: "channels" })
                }
              />
            </div>

            <div className="mt-auto rounded-2xl border border-white/10 bg-white/[0.04] p-3">
              <div className="mb-2 text-sm text-white/70">ارسال متن به جستجوی TV</div>
              <div className="flex gap-2">
                <input
                  value={searchText}
                  maxLength={100}
                  onChange={(event) => setSearchText(event.target.value)}
                  className="flex-1 rounded-xl border border-white/15 bg-black px-3 py-2 text-sm"
                  placeholder="متن جستجو"
                />
                <button
                  type="button"
                  disabled={!searchText.trim()}
                  className="rounded-xl bg-white/10 px-3 py-2 disabled:opacity-40"
                  onClick={() =>
                    void dispatch("remote.text", { value: searchText.trim() })
                  }
                >
                  ارسال
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PadButton({
  label,
  onPress,
  primary,
  repeatMs,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  /** movie.af hold-repeat cadence (~120ms for D-pad). */
  repeatMs?: number;
}) {
  const repeatRef = useRef<number | null>(null);

  const clearRepeat = () => {
    if (repeatRef.current !== null) {
      window.clearInterval(repeatRef.current);
      repeatRef.current = null;
    }
  };

  const startPress = (event: ReactPointerEvent<HTMLButtonElement>) => {
    // Fire on pointerdown — do not wait for click/mouseup.
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    onPress();
    clearRepeat();
    if (repeatMs && repeatMs > 0) {
      repeatRef.current = window.setInterval(() => onPress(), repeatMs);
    }
  };

  const endPress = (event: ReactPointerEvent<HTMLButtonElement>) => {
    clearRepeat();
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore
    }
  };

  return (
    <button
      type="button"
      onPointerDown={startPress}
      onPointerUp={endPress}
      onPointerCancel={endPress}
      onPointerLeave={endPress}
      onContextMenu={(event) => event.preventDefault()}
      className={`flex h-16 touch-manipulation items-center justify-center rounded-2xl text-lg font-bold select-none ${
        primary ? "bg-[#e11d48]" : "bg-[#1a1f29]"
      }`}
    >
      {label}
    </button>
  );
}

function Shortcut({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onPointerDown={(event) => {
        event.preventDefault();
        onClick();
      }}
      className="touch-manipulation select-none rounded-full bg-[#1a1f29] px-3 py-3 text-sm font-semibold"
    >
      {label}
    </button>
  );
}
