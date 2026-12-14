import { useState } from "react";
import { AlertCircle, Mail } from "lucide-react";
import { Link } from "react-router-dom";
import AuthForm from "../components/AuthForm";
import Button from "../components/Button";
import { requestPasswordReset } from "../services/api";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [serverError, setServerError] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting) return;

    if (!email.trim()) {
      setError("Email address is required.");
      setNotice("");
      setServerError("");
      return;
    }

    if (!EMAIL_PATTERN.test(email.trim())) {
      setError("Enter a valid email address.");
      setNotice("");
      setServerError("");
      return;
    }

    setError("");
    setServerError("");
    setNotice("");
    setIsSubmitting(true);

    try {
      const response = await requestPasswordReset(email.trim().toLowerCase());
      setNotice(response.message);
    } catch (err) {
      setServerError(
        err.message || "Unable to process password reset request right now."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthForm
      title="Reset Your Password"
      subtitle="Enter the email associated with your DocuMate AI account"
      notice={notice}
      onSubmit={handleSubmit}
      footer={
        <p>
          Remembered your password?{" "}
          <Link
            to="/login"
            className="font-semibold text-blue-600 hover:text-blue-700"
          >
            Back to Login
          </Link>
        </p>
      }
    >
      {serverError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-medium text-rose-800"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{serverError}</span>
        </div>
      )}

      <div>
        <label
          htmlFor="forgot-email"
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
            id="forgot-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            aria-invalid={Boolean(error)}
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-4 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
          />
        </div>
        {error && (
          <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>
        )}
      </div>

      <div className="pt-2">
        <Button
          type="submit"
          variant="primary"
          size="md"
          className="w-full"
          disabled={isSubmitting}
        >
          {isSubmitting ? "Submitting Request..." : "Send Reset Instructions"}
        </Button>
      </div>
    </AuthForm>
  );
}
