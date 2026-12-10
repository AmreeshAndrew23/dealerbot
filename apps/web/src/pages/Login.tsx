import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError, type Me } from "../api";
import { Icon } from "../icons";
import { t, LanguageSelect } from "@fmcg/i18n";

export function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const login = useMutation({
    mutationFn: () => api<Me>("/v1/auth/login", { method: "POST", body: { email, password } }),
    onSuccess: (me) => {
      qc.setQueryData(["me"], me);
      const next = params.get("next");
      nav(next && next.startsWith("/") && !next.startsWith("//") ? next : "/", { replace: true });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };
  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <Link to="/" className="auth-back">← {t("OrderHippo website")}</Link>
        <LanguageSelect className="lang-select login-lang" id="login-language" />
        <span className="brand-mark" style={{ width: 36, height: 36, borderRadius: 9, display: "grid", placeItems: "center" }}>
          <img className="mark-img" src={import.meta.env.BASE_URL + "favicon.svg"} alt="" />
        </span>
        <h1>{t("Sign in")}</h1>
        <p className="sub">{t("OrderHippo for distributor staff")}</p>
        <div className="field">
          <label htmlFor="email">{t("Email")}</label>
          <input id="email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="password">{t("Password")}</label>
          <input id="password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {login.error && (
          <p className="error-text" role="alert">
            {login.error instanceof ApiError ? login.error.message : t("Could not reach the server.")}
          </p>
        )}
        <button className="btn primary" style={{ width: "100%" }} disabled={login.isPending}>
          {login.isPending ? t("Signing in…") : t("Sign in")}
        </button>
        <p className="hint" style={{ marginTop: 14 }}>
          <Link to="/forgot-password">{t("Forgot password?")}</Link>
          <br />
          {t("New staff join through an invitation link from the owner.")}</p>
      </form>
    </div>
  );
}
