"use client";

import { useCallback, useEffect, useState } from "react";
import { writeTvRemoteSession } from "../../lib/remote/session-storage";

type SessionPayload = {
  sessionId: string;
  pairingCode: string;
  tvToken: string;
  pairingExpiresAt?: string;
  qrUrl?: string;
  remoteUrl?: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
};

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8005/api";

function toFaDigits(value: string): string {
  return value.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)] ?? d);
}

function qrImageUrl(content: string): string {
  return `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(content)}`;
}

async function postSession(
  path: string,
  body?: unknown,
  tvToken?: string,
): Promise<SessionPayload> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (tvToken) {
    headers.Authorization = `Bearer ${tvToken}`;
    headers["X-Cinema-TV-Token"] = tvToken;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });

  const json = (await response.json().catch(() => ({}))) as {
    success?: boolean;
    message?: string;
    data?: SessionPayload;
  };

  if (!response.ok || !json.success || !json.data) {
    throw new Error(json.message || `HTTP ${response.status}`);
  }

  return json.data;
}

export default function TvRemotePairingModal({ open, onClose }: Props) {
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [fullscreenQr, setFullscreenQr] = useState(false);

  const createSession = useCallback(
    async (refresh = false) => {
      setLoading(true);
      setError("");
      try {
        const path =
          refresh && session
            ? `/tv/sessions/${encodeURIComponent(session.sessionId)}/refresh`
            : "/tv/sessions";
        const next = await postSession(
          path,
          refresh ? undefined : { device_label: "cinema-front-tv" },
          refresh ? session?.tvToken : undefined,
        );
        if (!next.tvToken && session?.tvToken) {
          next.tvToken = session.tvToken;
        }
        setSession(next);
        writeTvRemoteSession({
          sessionId: next.sessionId,
          tvToken: next.tvToken,
          pairingCode: next.pairingCode,
          createdAt: Date.now(),
        });
        setFullscreenQr(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "خطا");
      } finally {
        setLoading(false);
      }
    },
    [session],
  );

  useEffect(() => {
    if (!open) return;
    void createSession(false);
    // Intentionally only when modal opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="ریموت مجازی"
    >
      <div className="w-full max-w-3xl rounded-2xl border border-white/10 bg-[#12161f] p-5 text-white">
        <div className="mb-4 text-xl font-bold">ریموت مجازی</div>

        {loading && !session ? (
          <p className="text-white/70">در حال ساخت نشست…</p>
        ) : null}
        {error ? <p className="mb-3 text-rose-300">{error}</p> : null}

        {session ? (
          fullscreenQr ? (
            <div className="text-center">
              <img
                alt="QR"
                src={qrImageUrl(session.qrUrl || session.remoteUrl || "")}
                width={320}
                height={320}
                className="mx-auto rounded-xl bg-white p-3"
              />
              <div className="mt-4 text-5xl font-extrabold tracking-widest">
                {toFaDigits(session.pairingCode)}
              </div>
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-2">
              <div>
                <div className="mb-2 text-sm text-white/60">برای اتصال اسکن کنید</div>
                <img
                  alt="QR"
                  src={qrImageUrl(session.qrUrl || session.remoteUrl || "")}
                  width={200}
                  height={200}
                  className="rounded-xl bg-white p-2"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm text-white/60">لینک ریموت</label>
                <input
                  readOnly
                  value={session.remoteUrl || ""}
                  className="mb-3 w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-left text-sm"
                  dir="ltr"
                />
                <label className="mb-1 block text-sm text-white/60">کد اتصال</label>
                <div className="rounded-xl bg-black px-4 py-4 text-center text-4xl font-extrabold tracking-[0.2em]">
                  {toFaDigits(session.pairingCode)}
                </div>
                <p className="mt-2 text-sm text-white/55">
                  این کد را در ریموت گوشی وارد کنید
                </p>
              </div>
            </div>
          )
        ) : null}

        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            className="rounded-xl bg-[#e11d48] px-4 py-3 font-bold"
            onClick={onClose}
            data-tv-focusable
          >
            بستن
          </button>
          <button
            type="button"
            className="rounded-xl border border-white/20 px-4 py-3"
            disabled={loading}
            onClick={() => void createSession(true)}
            data-tv-focusable
          >
            دریافت کد جدید
          </button>
          <button
            type="button"
            className="rounded-xl border border-white/20 px-4 py-3"
            onClick={() => setFullscreenQr((value) => !value)}
            data-tv-focusable
          >
            QR تمام صفحه
          </button>
        </div>
      </div>
    </div>
  );
}
