import { useState, type FormEvent } from "react"
import { AUTH_LINK_CLASS, AuthLink } from "./auth-link"
import type { ResetPasswordFormLabels, ResetPasswordFormProps } from "../types"
import { AuthAlert } from "./auth-alert"
import { AuthField } from "./auth-field"
import { AuthOtpField, OTP_LENGTH } from "./auth-otp-field"
import { AuthSubmit } from "./auth-submit"
import { MIN_PASSWORD_LENGTH } from "../account-settings"


const DEFAULTS: Required<ResetPasswordFormLabels> = {
  title: "Nouveau mot de passe",
  subtitle: "Entre le code à 6 chiffres reçu par e-mail et ton nouveau mot de passe.",
  codePlaceholder: "Code de vérification",
  passwordPlaceholder: "Nouveau mot de passe",
  passwordHint: `Au moins ${MIN_PASSWORD_LENGTH} caractères.`,
  confirmPlaceholder: "Confirme le mot de passe",
  submit: "Réinitialiser",
  submitPending: "Réinitialisation…",
  resend: "Renvoyer le code",
  resendPending: "Envoi…",
  resent: "Un nouveau code vient de t'être envoyé.",
  rememberPassword: "Tu t'en souviens finalement ?",
  login: "Se connecter",
  codeRequired: "Entre le code à 6 chiffres",
  passwordTooShort: `Le mot de passe doit faire au moins ${MIN_PASSWORD_LENGTH} caractères`,
  passwordMismatch: "Les deux mots de passe ne correspondent pas",
  resetFailed: "La réinitialisation a échoué",
  resendFailed: "L'envoi du code a échoué",
  codeSpent: "Ce code a expiré ou a déjà servi. Demande un nouveau code.",
  secondFactorTitle:
    "Ton compte est protégé par une double authentification : entre le code de ton application pour finir.",
  secondFactorPlaceholder: "Code de ton application d'authentification",
  secondFactorHint: "Les 6 chiffres affichés, ou un de tes codes de secours.",
  secondFactorSubmit: "Valider",
  secondFactorInvalid: "Ce code n'est pas le bon. Réessaie.",
  passwordReused:
    "Ce mot de passe est celui que tu utilises déjà. Choisis-en un nouveau.",
  passwordRefused:
    "Ce mot de passe est trop faible ou déjà apparu dans une fuite de données. Choisis-en un autre.",
  chooseAccountTitle:
    "Cette adresse de secours protège plusieurs comptes. Choisis celui dont tu changes le mot de passe.",
}

const CODE_SPENT = new Set(["invalid_code", "flow_expired"])

interface RecoveredAccount {
  identity_id: string
  email: string
}

function accountsOf(body: unknown): Array<RecoveredAccount> {
  const accounts = (body as { error?: { accounts?: unknown } } | null)?.error?.accounts
  return Array.isArray(accounts) ? (accounts as Array<RecoveredAccount>) : []
}

function errorCodeOf(body: unknown): string | undefined {
  const b = body as { code?: unknown; error?: { code?: unknown } } | null
  const code = b?.error?.code ?? b?.code
  return typeof code === "string" ? code : undefined
}

export function ResetPasswordForm({
  email,
  onSuccess,
  loginUrl = "/login",
  labels,
  submitClassName,
  fieldClassName,
  linkComponent,
  authClient,
}: ResetPasswordFormProps) {
  const t = { ...DEFAULTS, ...labels }
  const [otp, setOtp] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [error, setError] = useState<string | undefined>()
  const [isResetting, setIsResetting] = useState(false)
  const [isResending, setIsResending] = useState(false)
  const [resendMessage, setResendMessage] = useState<string | undefined>()
  const [secondFactor, setSecondFactor] = useState(false)
  const [factorCode, setFactorCode] = useState("")
  const [accounts, setAccounts] = useState<Array<RecoveredAccount>>([])

  const tooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH
  const mismatch = confirmPassword.length > 0 && confirmPassword !== password

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (otp.length < OTP_LENGTH) {
      setError(t.codeRequired)
      return
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(t.passwordTooShort)
      return
    }
    if (password !== confirmPassword) {
      setError(t.passwordMismatch)
      return
    }
    await reset("/api/auth/email-otp/reset-password", { email, otp, password })
  }

  const reset = async (path: string, payload: unknown) => {
    setError(undefined)
    setResendMessage(undefined)
    setIsResetting(true)
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        const code = errorCodeOf(body)
        if (code === "second_factor_required" && authClient.secondFactor) {
          setAccounts([])
          setSecondFactor(true)
          return
        }
        if (code === "choose_account") {
          setAccounts(accountsOf(body))
          return
        }
        setError(
          code === "password_reused"
            ? t.passwordReused
            : code === "password_refused"
              ? t.passwordRefused
              : code && CODE_SPENT.has(code)
                ? t.codeSpent
                : t.resetFailed,
        )
        return
      }
      onSuccess?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : t.resetFailed)
    } finally {
      setIsResetting(false)
    }
  }

  const handleSecondFactor = async (e: FormEvent) => {
    e.preventDefault()
    if (!authClient.secondFactor || !factorCode.trim()) return
    setError(undefined)
    setIsResetting(true)
    try {
      const res = await authClient.secondFactor.verify({
        code: factorCode.trim(),
        password,
      })
      if (res?.error) {
        const code = res.error.code
        setError(
          code === "invalid_code"
            ? t.secondFactorInvalid
            : code === "flow_expired"
              ? t.codeSpent
              : (res.error.message ?? t.resetFailed),
        )
        return
      }
      onSuccess?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : t.resetFailed)
    } finally {
      setIsResetting(false)
    }
  }

  const handleResend = async () => {
    setError(undefined)
    setResendMessage(undefined)
    setIsResending(true)
    try {
      const res = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "forget-password",
      })
      if (res?.error) {
        setError(t.resendFailed)
        return
      }
      setResendMessage(t.resent)
    } catch (err) {
      setError(err instanceof Error ? err.message : t.resendFailed)
    } finally {
      setIsResending(false)
    }
  }

  return (
    <div className="space-y-7">
      <AuthAlert>{error}</AuthAlert>
      <AuthAlert tone="success">{resendMessage}</AuthAlert>

      {accounts.length > 0 && !secondFactor ? (
        <div className="space-y-[1.125rem]">
          <p className="text-sm text-muted-foreground">{t.chooseAccountTitle}</p>
          {accounts.map((account) => (
            <button
              key={account.identity_id}
              type="button"
              disabled={isResetting}
              onClick={() =>
                void reset("/api/auth/recovery/choose", {
                  identity_id: account.identity_id,
                  password,
                })
              }
              className={submitClassName ?? "w-full rounded border px-4 py-2 text-sm font-medium disabled:opacity-55"}
            >
              {account.email}
            </button>
          ))}
        </div>
      ) : secondFactor ? (
        <form
          onSubmit={handleSecondFactor}
          className="space-y-[1.125rem]"
          noValidate
        >
          <p className="text-sm text-muted-foreground">{t.secondFactorTitle}</p>
          <AuthField
            label={t.secondFactorPlaceholder}
            type="text"
            inputMode="numeric"
            value={factorCode}
            onChange={(e) => setFactorCode(e.target.value)}
            required
            autoFocus
            disabled={isResetting}
            autoComplete="one-time-code"
            description={t.secondFactorHint}
          />
          <AuthSubmit
            spacedAbove
            pending={isResetting}
            disabled={!factorCode.trim()}
            pendingLabel={t.submitPending}
            className={submitClassName}
          >
            {t.secondFactorSubmit}
          </AuthSubmit>
        </form>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-[1.125rem]" noValidate>
          <AuthOtpField
            id="reset-password-otp"
            label={t.codePlaceholder}
            value={otp}
            onChange={setOtp}
            disabled={isResetting}
            fieldClassName={fieldClassName}
          />

          <AuthField
            label={t.passwordPlaceholder}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            disabled={isResetting}
            autoComplete="new-password"
            description={t.passwordHint}
            invalid={tooShort}
          />

          <AuthField
            label={t.confirmPlaceholder}
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            disabled={isResetting}
            autoComplete="new-password"
            invalid={mismatch}
          />

          <AuthSubmit
            spacedAbove
            pending={isResetting}
            disabled={otp.length < OTP_LENGTH || !password || !confirmPassword}
            pendingLabel={t.submitPending}
            className={submitClassName}
          >
            {t.submit}
          </AuthSubmit>
        </form>
      )}

      <div className="space-y-4 text-center text-sm text-muted-foreground">
        <button
          type="button"
          onClick={handleResend}
          disabled={isResending}
          className="rounded font-medium text-foreground underline underline-offset-4 decoration-foreground/25 transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-55"
        >
          {isResending ? t.resendPending : t.resend}
        </button>

        <p>
          {t.rememberPassword}{" "}
          <AuthLink
            to={loginUrl}
            as={linkComponent}
            className={AUTH_LINK_CLASS}
          >
            {t.login}
          </AuthLink>
        </p>
      </div>
    </div>
  )
}

// See LoginForm.defaults.
ResetPasswordForm.defaults = {
  title: DEFAULTS.title,
  subtitle: DEFAULTS.subtitle,
}
