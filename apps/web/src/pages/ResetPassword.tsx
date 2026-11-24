// Forgot password: ask for a reset link by email, then choose a new password from that link.
//   /forgot-password            enter your email; the same answer whether or not it has an account
//   /reset-password?token=...   choose a new password (the link works once, for 30 minutes)
import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Could not reach the server.");

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const ask = useMutation({ mutationFn: () => api("/v1/auth/forgot-password", { method: "POST", body: { email } }) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    ask.mutate();
  };
  if (ask.isSuccess) {
    return (
      <div className="auth">
        <div className="card">
          <h1>Check your email</h1>
          <p className="sub">
            If <strong>{email}</strong> has an account, we've sent it a link to choose a new password. The link works for 30 minutes. Check your spam folder too.
          </p>
          <Link className="btn" style={{ width: "100%" }} to="/login">
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <h1>Forgot password</h1>
        <p className="sub">Enter the email you sign in with. We'll send you a link to choose a new password.</p>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {ask.error && (
          <p className="error-text" role="alert">
            {errorText(ask.error)}
          </p>
        )}
        <button className="btn primary" style={{ width: "100%" }} disabled={ask.isPending}>
          {ask.isPending ? "Sending…" : "Send reset link"}
        </button>
        <p className="hint" style={{ marginTop: 14 }}>
          <Link to="/login">Back to sign in</Link>
        </p>
      </form>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  // Read once, then dropped from the address bar so it is not left in history or shared by accident.
  const [token] = useState(() => {
    const t = params.get("token") ?? "";
    if (t) history.replaceState(null, "", "/reset-password");
    return t;
  });
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const info = useQuery({
    queryKey: ["reset", token],
    queryFn: () => api<{ email: string }>(`/v1/auth/reset-password/${encodeURIComponent(token)}`),
    enabled: token.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const save = useMutation({ mutationFn: () => api("/v1/auth/reset-password", { method: "POST", body: { token, password } }) });
  const mismatch = again.length > 0 && again !== password;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!mismatch) save.mutate();
  };

  if (save.isSuccess) {
    return (
      <div className="auth">
        <div className="card">
          <h1>Password changed</h1>
          <p className="sub">You've been signed out on every device. Sign in with your new password.</p>
          <Link className="btn primary" style={{ width: "100%" }} to="/login">
            Sign in
          </Link>
        </div>
      </div>
    );
  }
  if (!token || info.error) {
    return (
      <div className="auth">
        <div className="card">
          <h1>Link not valid</h1>
          <p className="sub">This link has expired or was already used.</p>
          <Link className="btn primary" style={{ width: "100%" }} to="/forgot-password">
            Get a new link
          </Link>
        </div>
      </div>
    );
  }
  if (!info.data) return <div className="empty">Loading…</div>;
  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <h1>Choose a new password</h1>
        <p className="sub">{info.data.email}</p>
        <div className="field">
          <label htmlFor="pw">New password</label>
          <input id="pw" className="input" type="password" required minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <span className="hint">At least 10 characters.</span>
        </div>
        <div className="field">
          <label htmlFor="pw2">Type it again</label>
          <input id="pw2" className="input" type="password" required autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          {mismatch && <span className="error-text">The two passwords are different.</span>}
        </div>
        {save.error && (
          <p className="error-text" role="alert">
            {errorText(save.error)}
          </p>
        )}
        <button className="btn primary" style={{ width: "100%" }} disabled={save.isPending || mismatch}>
          {save.isPending ? "Saving…" : "Save new password"}
        </button>
      </form>
    </div>
  );
}
