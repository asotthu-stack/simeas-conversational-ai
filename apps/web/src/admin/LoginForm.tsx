import { useState, type FormEvent } from "react";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { t, type TranslationKey } from "../i18n";
import { useAdminSession } from "./session/AdminSessionContext";
import styles from "./LoginForm.module.css";
import type { AdminApiErrorCode } from "./types";

const LOGIN_ERROR_KEYS: Partial<Record<AdminApiErrorCode, TranslationKey>> = {
  invalid_credentials: "admin.login.error.invalid_credentials",
  forbidden: "admin.login.error.forbidden",
  network_error: "admin.login.error.network_error",
};

const TOTP_ERROR_KEYS: Partial<Record<AdminApiErrorCode, TranslationKey>> = {
  invalid_credentials: "admin.totp.error.invalid_credentials",
  forbidden: "admin.totp.error.forbidden",
  network_error: "admin.totp.error.network_error",
};

interface LoginFormProps {
  /** `page`: eigenständige Anmeldeseite. `overlay`: über der gemounteten Fachoberfläche bei abgelaufener Sitzung (Auftrag §3). */
  variant: "page" | "overlay";
}

/**
 * Zweistufige Inhaber-Anmeldung (Vertrag §3.1): Benutzername/Passwort → Bestätigungscode
 * (oder wahlweise Wiederherstellungscode). Fehlermeldungen verraten nie, ob ein
 * Benutzername existiert oder welcher der beiden Schritte fehlgeschlagen ist.
 */
export function LoginForm({ variant }: LoginFormProps) {
  const { state, submitCredentials, submitTotp, backToCredentials } = useAdminSession();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);

  function handleCredentialsSubmit(event: FormEvent) {
    event.preventDefault();
    void submitCredentials(username.trim(), password);
  }

  function handleTotpSubmit(event: FormEvent) {
    event.preventDefault();
    void submitTotp(useRecovery ? { recoveryCode: recoveryCode.trim() } : { code: code.trim() });
  }

  const headingId = variant === "overlay" ? "admin-session-expired-heading" : "admin-login-heading";

  return (
    <Card as="section" className={styles.card} aria-labelledby={headingId} role={variant === "overlay" ? "dialog" : undefined} aria-modal={variant === "overlay" ? true : undefined}>
      <h2 id={headingId}>{variant === "overlay" ? t("admin.sessionExpired.title") : t("admin.login.heading")}</h2>
      {variant === "overlay" ? <p className={styles.intro}>{t("admin.sessionExpired.reloginIntro")}</p> : null}

      {state.loginStep === "credentials" ? (
        <form className={styles.card} onSubmit={handleCredentialsSubmit}>
          <div aria-live="polite">
            {state.loginErrorCode ? (
              <p className={styles.notice} data-status="err">
                {t(LOGIN_ERROR_KEYS[state.loginErrorCode] ?? "admin.login.error.unknown")}
              </p>
            ) : null}
          </div>
          <div className={styles.field}>
            <label htmlFor="admin-username">{t("admin.login.usernameLabel")}</label>
            <input
              id="admin-username"
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="admin-password">{t("admin.login.passwordLabel")}</label>
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <p className={styles.lockoutHint}>{t("admin.login.lockoutHint")}</p>
          <div className={styles.actions}>
            <Button type="submit" loading={state.loginPending} disabled={username.trim().length === 0 || password.length === 0}>
              {t("admin.login.submit")}
            </Button>
          </div>
        </form>
      ) : (
        <form className={styles.card} onSubmit={handleTotpSubmit}>
          <p className={styles.intro}>{t("admin.totp.intro")}</p>
          <div aria-live="polite">
            {state.totpErrorCode ? (
              <p className={styles.notice} data-status="err">
                {t(TOTP_ERROR_KEYS[state.totpErrorCode] ?? "admin.totp.error.unknown")}
              </p>
            ) : null}
          </div>
          {!useRecovery ? (
            <div className={styles.field}>
              <label htmlFor="admin-totp-code">{t("admin.totp.codeLabel")}</label>
              <input
                id="admin-totp-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className={styles.codeInput}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
                required
              />
            </div>
          ) : (
            <div className={styles.field}>
              <label htmlFor="admin-recovery-code">{t("admin.totp.recoveryLabel")}</label>
              <input
                id="admin-recovery-code"
                type="text"
                autoComplete="off"
                value={recoveryCode}
                onChange={(event) => setRecoveryCode(event.target.value)}
                required
              />
            </div>
          )}
          <button type="button" className={styles.toggle} onClick={() => setUseRecovery((value) => !value)}>
            {useRecovery ? t("admin.totp.recoveryToggleToCode") : t("admin.totp.recoveryToggleToRecovery")}
          </button>
          <div className={styles.actions}>
            <Button type="submit" loading={state.totpPending} disabled={(useRecovery ? recoveryCode.trim().length === 0 : code.length !== 6)}>
              {t("admin.totp.submit")}
            </Button>
            <Button type="button" variant="ghost" onClick={backToCredentials}>
              {t("admin.totp.back")}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
