import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError, type Me, type Role } from "../api";
import { t, tk } from "@fmcg/i18n";

const ROLE_TEXT: Record<Role, string> = {
  OWNER: tk("Owner: full access including users and settings"),
  OPERATOR: tk("Operator: review orders, approve, and reply to shops"),
  VIEWER: tk("Viewer: read-only access"),
};

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const nav = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const info = useQuery({
    queryKey: ["invite", token],
    queryFn: () => api<{ email: string; role: Role; tenant_name: string; existing_user: boolean }>(`/v1/auth/invitations/${encodeURIComponent(token)}`),
    enabled: token.length > 0,
    retry: false,
  });
  const accept = useMutation({
    mutationFn: () => api<Me>("/v1/auth/accept-invite", { method: "POST", body: { token, password, display_name: name || undefined } }),
    onSuccess: (me) => {
      qc.setQueryData(["me"], me);
      nav("/", { replace: true });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    accept.mutate();
  };

  if (!token || info.error) {
    return (
      <div className="auth">
        <div className="card">
          <h1>{t("Invitation not valid")}</h1>
          <p className="sub">{t("This link has expired or was already used. Ask the owner to send a new invitation.")}</p>
        </div>
      </div>
    );
  }
  if (!info.data) return <div className="empty">{t("Loading…")}</div>;
  const inv = info.data;
  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <h1>{t("Join {tenant_name}", { tenant_name: inv.tenant_name })}</h1>
        <p className="sub">
          {inv.email}
          <br />
          {t(ROLE_TEXT[inv.role])}
        </p>
        {!inv.existing_user && (
          <div className="field">
            <label htmlFor="name">{t("Your name")}</label>
            <input id="name" className="input" required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </div>
        )}
        <div className="field">
          <label htmlFor="pw">{inv.existing_user ? t("Your existing password") : t("Choose a password")}</label>
          <input
            id="pw"
            className="input"
            type="password"
            required
            minLength={inv.existing_user ? 1 : 10}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={inv.existing_user ? "current-password" : "new-password"}
          />
          {!inv.existing_user && <span className="hint">{t("At least 10 characters.")}</span>}
        </div>
        {accept.error && (
          <p className="error-text" role="alert">
            {accept.error instanceof ApiError ? accept.error.message : t("Could not reach the server.")}
          </p>
        )}
        <button className="btn primary" style={{ width: "100%" }} disabled={accept.isPending}>
          {accept.isPending ? t("Joining…") : t("Join")}
        </button>
      </form>
    </div>
  );
}
