"use client";

import { useEffect, useState } from "react";
import {
  HiOutlineCheckCircle,
  HiOutlineKey,
  HiOutlineUserCircle,
} from "react-icons/hi";
import { useAuth } from "../../contexts/AuthContext";
import { authService } from "../../lib/auth";

export default function AdminProfilePage() {
  const { user, refreshUser } = useAuth();
  const [profileForm, setProfileForm] = useState({ name: "", email: "" });
  const [passwordForm, setPasswordForm] = useState({
    current_password: "",
    password: "",
    password_confirmation: "",
  });
  const [profileSubmitting, setProfileSubmitting] = useState(false);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [profileSuccess, setProfileSuccess] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState("");

  useEffect(() => {
    if (!user) {
      return;
    }

    setProfileForm({
      name: user.name ?? "",
      email: user.email ?? "",
    });
  }, [user]);

  const handleProfileSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    setProfileError("");
    setProfileSuccess("");
    setProfileSubmitting(true);

    const response = await authService.updateStaffProfile(profileForm);

    if (response.success) {
      setProfileSuccess("پروفایل با موفقیت به‌روزرسانی شد.");
      await refreshUser({ includePermissions: true });
    } else {
      const firstError = response.errors
        ? Object.values(response.errors)[0]?.[0]
        : undefined;
      setProfileError(
        firstError || response.message || "به‌روزرسانی پروفایل انجام نشد.",
      );
    }

    setProfileSubmitting(false);
  };

  const handlePasswordSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    setPasswordError("");
    setPasswordSuccess("");

    if (passwordForm.password !== passwordForm.password_confirmation) {
      setPasswordError("تکرار رمز عبور با رمز جدید یکسان نیست.");
      return;
    }

    setPasswordSubmitting(true);

    const response = await authService.changeStaffPassword(passwordForm);

    if (response.success) {
      setPasswordSuccess("رمز عبور با موفقیت تغییر کرد.");
      setPasswordForm({
        current_password: "",
        password: "",
        password_confirmation: "",
      });
    } else {
      const firstError = response.errors
        ? Object.values(response.errors)[0]?.[0]
        : undefined;
      setPasswordError(
        firstError || response.message || "تغییر رمز عبور انجام نشد.",
      );
    }

    setPasswordSubmitting(false);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-white/10 bg-[#0b1720] p-6">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#f5c518]/25 bg-[#f5c518]/12 text-[#f8d977]">
            <HiOutlineUserCircle className="h-8 w-8" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white">پروفایل من</h1>
            <p className="mt-2 text-sm text-[#8ea4b3]">
              به‌روزرسانی اطلاعات حساب و تغییر رمز عبور پنل
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-[32px] border border-white/10 bg-[#0b1720] p-6">
        <h2 className="text-xl font-bold text-white">اطلاعات حساب</h2>
        <p className="mt-2 text-sm leading-7 text-[#8ea4b3]">
          نام و ایمیل نمایش‌داده‌شده در پنل را از اینجا تغییر دهید.
        </p>

        {profileError ? (
          <div className="mt-5 rounded-2xl border border-[#fb7185]/25 bg-[#fb7185]/10 px-4 py-3 text-sm text-[#fecdd3]">
            {profileError}
          </div>
        ) : null}

        {profileSuccess ? (
          <div className="mt-5 flex items-center gap-2 rounded-2xl border border-[#34d399]/25 bg-[#34d399]/10 px-4 py-3 text-sm text-[#86efac]">
            <HiOutlineCheckCircle className="h-5 w-5" />
            {profileSuccess}
          </div>
        ) : null}

        <form className="mt-6 space-y-5" onSubmit={handleProfileSubmit}>
          <div className="grid gap-5 md:grid-cols-2">
            <label className="block">
              <span className="mb-2 block text-sm text-[#8ea4b3]">نام</span>
              <input
                value={profileForm.name}
                onChange={(event) =>
                  setProfileForm((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
                className="w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white outline-none transition focus:border-[#f5c518]/45"
                required
              />
            </label>

            <label className="block">
              <span className="mb-2 block text-sm text-[#8ea4b3]">ایمیل</span>
              <input
                type="email"
                value={profileForm.email}
                onChange={(event) =>
                  setProfileForm((current) => ({
                    ...current,
                    email: event.target.value,
                  }))
                }
                className="w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white outline-none transition focus:border-[#f5c518]/45"
                required
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={profileSubmitting}
            className="inline-flex items-center justify-center rounded-2xl bg-[#f5c518] px-5 py-3 text-sm font-semibold text-black transition hover:bg-[#e1b400] disabled:opacity-70"
          >
            {profileSubmitting ? "در حال ذخیره..." : "ذخیره پروفایل"}
          </button>
        </form>
      </section>

      <section className="rounded-[32px] border border-white/10 bg-[#0b1720] p-6">
        <div className="flex items-center gap-3">
          <HiOutlineKey className="h-5 w-5 text-[#7dd3fc]" />
          <h2 className="text-xl font-bold text-white">تغییر رمز عبور</h2>
        </div>
        <p className="mt-2 text-sm leading-7 text-[#8ea4b3]">
          برای امنیت حساب، رمز جدید باید حداقل ۸ کاراکتر باشد.
        </p>

        {passwordError ? (
          <div className="mt-5 rounded-2xl border border-[#fb7185]/25 bg-[#fb7185]/10 px-4 py-3 text-sm text-[#fecdd3]">
            {passwordError}
          </div>
        ) : null}

        {passwordSuccess ? (
          <div className="mt-5 flex items-center gap-2 rounded-2xl border border-[#34d399]/25 bg-[#34d399]/10 px-4 py-3 text-sm text-[#86efac]">
            <HiOutlineCheckCircle className="h-5 w-5" />
            {passwordSuccess}
          </div>
        ) : null}

        <form className="mt-6 space-y-5" onSubmit={handlePasswordSubmit}>
          <label className="block max-w-xl">
            <span className="mb-2 block text-sm text-[#8ea4b3]">رمز فعلی</span>
            <input
              type="password"
              value={passwordForm.current_password}
              onChange={(event) =>
                setPasswordForm((current) => ({
                  ...current,
                  current_password: event.target.value,
                }))
              }
              className="w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white outline-none transition focus:border-[#f5c518]/45"
              required
              autoComplete="current-password"
            />
          </label>

          <div className="grid gap-5 md:grid-cols-2">
            <label className="block">
              <span className="mb-2 block text-sm text-[#8ea4b3]">
                رمز جدید
              </span>
              <input
                type="password"
                value={passwordForm.password}
                onChange={(event) =>
                  setPasswordForm((current) => ({
                    ...current,
                    password: event.target.value,
                  }))
                }
                className="w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white outline-none transition focus:border-[#f5c518]/45"
                required
                minLength={8}
                autoComplete="new-password"
              />
            </label>

            <label className="block">
              <span className="mb-2 block text-sm text-[#8ea4b3]">
                تکرار رمز جدید
              </span>
              <input
                type="password"
                value={passwordForm.password_confirmation}
                onChange={(event) =>
                  setPasswordForm((current) => ({
                    ...current,
                    password_confirmation: event.target.value,
                  }))
                }
                className="w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white outline-none transition focus:border-[#f5c518]/45"
                required
                minLength={8}
                autoComplete="new-password"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={passwordSubmitting}
            className="inline-flex items-center justify-center rounded-2xl bg-[#f5c518] px-5 py-3 text-sm font-semibold text-black transition hover:bg-[#e1b400] disabled:opacity-70"
          >
            {passwordSubmitting ? "در حال تغییر..." : "تغییر رمز عبور"}
          </button>
        </form>
      </section>
    </div>
  );
}
