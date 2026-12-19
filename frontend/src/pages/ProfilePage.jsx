import { useState } from "react";
import { CheckCircle2, Mail, ShieldCheck, User } from "lucide-react";
import { useNavigate } from "react-router-dom";
import AiApiKeySettingsCard from "../components/AiApiKeySettingsCard";
import Button from "../components/Button";
import PageHeader from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";

export default function ProfilePage() {
  const { user, updateProfile, logout } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState(user?.full_name || "");
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  async function handleSave(event) {
    event.preventDefault();
    if (isSaving) return;

    const trimmed = fullName.trim();
    if (trimmed.length < 2 || trimmed.length > 100) {
      setError("Full name must be between 2 and 100 characters.");
      setSuccessMessage("");
      return;
    }

    setError("");
    setSuccessMessage("");
    setIsSaving(true);

    try {
      const updated = await updateProfile({ full_name: trimmed });
      setFullName(updated.full_name);
      setSuccessMessage("Your profile has been updated.");
    } catch (err) {
      setError(err.message || "Unable to update profile.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleLogout() {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      await logout();
      navigate("/login", { replace: true });
    } finally {
      setIsLoggingOut(false);
    }
  }

  const createdDate = user?.created_at
    ? new Date(user.created_at).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    })
    : "—";

  return (
    <div className="flex-1 bg-white">
      <PageHeader
        badge="Account Settings"
        title="Your Profile"
        description="View your DocuMate AI account details and manage your display information."
        icon={<User className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto grid max-w-4xl grid-cols-1 gap-8 px-4 py-10 sm:px-6 lg:grid-cols-3 lg:px-8">
        <aside className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6 lg:col-span-1">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 text-xl font-bold text-white">
            {(user?.full_name || "U").charAt(0).toUpperCase()}
          </div>
          <h2 className="mt-4 text-lg font-bold text-slate-900">
            {user?.full_name}
          </h2>
          <p className="mt-0.5 break-all text-sm text-slate-600">
            {user?.email}
          </p>

          <dl className="mt-6 space-y-3 border-t border-slate-200 pt-5 text-xs">
            <div className="flex items-center justify-between">
              <dt className="text-slate-500">Account Status</dt>
              <dd className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{user?.is_active ? "Active" : "Inactive"}</span>
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-500">Email Verification</dt>
              <dd className="font-semibold text-slate-700">
                {user?.is_verified ? "Verified" : "Pending"}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-500">Member Since</dt>
              <dd className="font-medium text-slate-700">{createdDate}</dd>
            </div>
          </dl>

          <div className="mt-6 border-t border-slate-200 pt-5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              disabled={isLoggingOut}
              onClick={handleLogout}
            >
              {isLoggingOut ? "Signing out..." : "Sign Out"}
            </Button>
          </div>
        </aside>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-2">
          <h2 className="text-lg font-bold text-slate-900">
            Profile Information
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Update your display name. Your email address and account permissions
            are managed securely by the server.
          </p>

          {successMessage && (
            <div
              role="status"
              className="mt-5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900"
            >
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-emerald-600"
                aria-hidden="true"
              />
              <span>{successMessage}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSave} noValidate className="mt-6 space-y-5">
            <div>
              <label
                htmlFor="profile-full-name"
                className="block text-sm font-medium text-slate-800"
              >
                Full Name
              </label>
              <div className="relative mt-1.5">
                <User
                  className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="profile-full-name"
                  type="text"
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-4 pl-10 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="profile-email"
                className="block text-sm font-medium text-slate-800"
              >
                Email Address
              </label>
              <div className="relative mt-1.5">
                <Mail
                  className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="profile-email"
                  type="email"
                  value={user?.email || ""}
                  disabled
                  readOnly
                  className="w-full cursor-not-allowed rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-4 pl-10 text-sm text-slate-500"
                />
              </div>
            </div>

            <div className="flex justify-end border-t border-slate-100 pt-4">
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={isSaving}
              >
                {isSaving ? "Saving Changes..." : "Save Changes"}
              </Button>
            </div>
          </form>
        </section>

        <div className="lg:col-span-3">
          <AiApiKeySettingsCard />
        </div>
      </div>
    </div>
  );
}

