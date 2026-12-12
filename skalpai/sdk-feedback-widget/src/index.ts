import {
  DEFAULT_CHAT_ENDPOINT,
  DEFAULT_HELP_ENDPOINT,
  HelpError,
  HelpTokenSource,
  escalateHelp,
  linkify,
  listRoomPosts,
  loadThread,
  postToRoom,
  saveThread,
  sendHelpTurn,
  subjectOf,
  supportReplies,
  visitorId,
  type HelpErrorKind,
  type HelpThread,
} from './help.js';

export * from './help.js';

export const HELP_ESCALATED_EVENT = 'skalpai-help-escalated';
const ROOM_POLL_MS = 5000;

export interface HelpEscalatedDetail {
  room: string;
  uri: string;
  conversation_id: string;
}

export type FeedbackType = 'bug' | 'idea' | 'other';

export type FeedbackSource = 'manual' | 'error' | 'nudge';

export type FeedbackLang = 'fr' | 'en';

export interface OpenFeedbackOptions {
  type?: FeedbackType;
  message?: string;
  source?: FeedbackSource;
  context?: Record<string, string>;
}

export const OPEN_EVENT = 'skalpai-feedback:open';
export const NUDGE_EVENT = 'skalpai-feedback:nudge';

export type Placement = 'bottom-left' | 'bottom-right' | 'inline';

export type Labels = {
  title: string;
  send: string;
  sending: string;
  close: string;
  bug: string;
  idea: string;
  other: string;
  placeholder: string;
  placeholder_bug: string;
  thanks: string;
  capture: string;
  capturing: string;
  remove_screenshot: string;
  attach: string;
  remove_attachment: string;
  email_placeholder: string;
  email_invalid: string;
  hide: string;
  show: string;
  nudge: string;
  context_attached: string;
  tab_help: string;
  tab_feedback: string;
  help_title: string;
  help_placeholder: string;
  help_intro: string;
  help_pending: string;
  help_rate_limited: string;
  help_error: string;
  help_retry: string;
  help_human: string;
  help_escalating: string;
  help_escalated: string;
  help_sign_in: string;
  help_go_feedback: string;
  help_you: string;
  help_assistant: string;
  help_support: string;
};

const FR_LABELS: Labels = {
  title: 'Votre avis',
  send: 'Envoyer',
  sending: 'Envoi…',
  close: 'Fermer',
  bug: 'Bug',
  idea: 'Avis ou idée',
  other: 'Autre',
  placeholder: 'Ce qui vous plaît, ce qui manque, une idée…',
  placeholder_bug: 'Qu’est-ce qui ne marche pas ? Que faisiez-vous ?',
  thanks: 'Merci pour votre retour !',
  capture: 'Capturer l’écran',
  capturing: 'Capture…',
  remove_screenshot: 'Retirer la capture',
  attach: 'Joindre une image',
  remove_attachment: 'Retirer la pièce jointe',
  email_placeholder: 'Votre email (pour une réponse)',
  email_invalid: 'Email invalide',
  hide: 'Masquer le bouton',
  show: 'Afficher le bouton avis',
  nudge: 'Un souci ? Dites-le-nous',
  context_attached: 'Détails techniques joints',
  tab_help: 'Aide',
  tab_feedback: 'Votre avis',
  help_title: 'Aide',
  help_placeholder: 'Posez votre question…',
  help_intro: 'Une question ? Écrivez-la, on vous répond tout de suite.',
  help_pending: 'Réponse en cours…',
  help_rate_limited: 'Trop de demandes, réessaie dans un instant.',
  help_error: 'La réponse n’a pas pu arriver.',
  help_retry: 'Réessayer',
  help_human: 'Parler à une personne',
  help_escalating: 'Mise en relation…',
  help_escalated: 'Une personne du support va te répondre.',
  help_sign_in: 'Connecte-toi pour parler à une personne, ou laisse-nous un message.',
  help_go_feedback: 'Laisser un message',
  help_you: 'Vous',
  help_assistant: 'Aide',
  help_support: 'Support',
};

const EN_LABELS: Labels = {
  title: 'Feedback',
  send: 'Send',
  sending: 'Sending…',
  close: 'Close',
  bug: 'Bug',
  idea: 'Opinion or idea',
  other: 'Other',
  placeholder: 'What you like, what’s missing, an idea…',
  placeholder_bug: 'What isn’t working? What were you doing?',
  thanks: 'Thanks for your feedback!',
  capture: 'Capture screen',
  capturing: 'Capturing…',
  remove_screenshot: 'Remove screenshot',
  attach: 'Attach image',
  remove_attachment: 'Remove attachment',
  email_placeholder: 'Your email (to get a reply)',
  email_invalid: 'Invalid email',
  hide: 'Hide the button',
  show: 'Show the feedback button',
  nudge: 'Something wrong? Tell us',
  context_attached: 'Technical details attached',
  tab_help: 'Help',
  tab_feedback: 'Feedback',
  help_title: 'Help',
  help_placeholder: 'Ask your question…',
  help_intro: 'A question? Type it, you get an answer right away.',
  help_pending: 'Answering…',
  help_rate_limited: 'Too many requests, try again in a moment.',
  help_error: 'The answer could not get through.',
  help_retry: 'Retry',
  help_human: 'Talk to a person',
  help_escalating: 'Connecting…',
  help_escalated: 'Someone from support will answer you.',
  help_sign_in: 'Sign in to talk to a person, or leave us a message.',
  help_go_feedback: 'Leave a message',
  help_you: 'You',
  help_assistant: 'Help',
  help_support: 'Support',
};

const LABELS_BY_LANG: Record<FeedbackLang, Labels> = { fr: FR_LABELS, en: EN_LABELS };

const NUDGE_SESSION_KEY = 'skalpai-feedback:nudged';
const NUDGE_DURATION_MS = 8000;
const RAGE_CLICK_COUNT = 3;
const RAGE_CLICK_WINDOW_MS = 800;
const RAGE_CLICK_RADIUS_PX = 30;
const MAX_CONTEXT_VALUE_CHARS = 2000;

export function openFeedback(options: OpenFeedbackOptions = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<OpenFeedbackOptions>(OPEN_EVENT, { detail: options }));
}

export function reportProblem(error: unknown, context: Record<string, string> = {}): void {
  const err = error instanceof Error ? error : null;
  openFeedback({
    type: 'bug',
    source: 'error',
    context: {
      ...context,
      error: err ? `${err.name}: ${err.message}` : String(error),
      ...(err?.stack ? { stack: err.stack } : {}),
    },
  });
}

export function nudgeFeedback(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(NUDGE_EVENT));
}

function formatContext(context: Record<string, string>): string {
  const lines = Object.entries(context).map(
    ([k, v]) => `${k}: ${v.length > MAX_CONTEXT_VALUE_CHARS ? v.slice(0, MAX_CONTEXT_VALUE_CHARS) + '…' : v}`,
  );
  return lines.length ? `\n\n---\n${lines.join('\n')}` : '';
}

const COLLAPSE_STORAGE_PREFIX = 'skalpai-feedback:collapsed:';

const MAX_ATTACHMENTS = 5;
const ALLOWED_MIME = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
// Per-attachment cap matches the server default (ATTACHMENT_MAX_BYTES, 5 MiB).
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
// Compression target for screenshots and oversized images.
const COMPRESS_MAX_DIMENSION = 1920;
const COMPRESS_QUALITY = 0.85;
// Threshold above which a user-picked image is recompressed to fit the cap.
const COMPRESS_THRESHOLD_BYTES = 1_500_000;

const STYLES = `
  :host {
    all: initial;
    font-family: system-ui, -apple-system, sans-serif;
    --skalpai-fab-inset-block: 16px;
    --skalpai-fab-inset-inline: 16px;
    --skalpai-panel-gap: 48px;
    --skalpai-bg: #ffffff;
    --skalpai-fg: #111111;
    --skalpai-panel: #ffffff;
    --skalpai-input: #ffffff;
    --skalpai-border: rgba(0,0,0,.1);
    --skalpai-border-soft: rgba(0,0,0,.06);
    --skalpai-muted: rgba(0,0,0,.4);
    --skalpai-muted-soft: rgba(0,0,0,.06);
    --skalpai-muted-soft-hover: rgba(0,0,0,.1);
    --skalpai-accent: #7c3aed;
    --skalpai-disabled: rgba(0,0,0,.08);
    --skalpai-disabled-fg: rgba(0,0,0,.35);
  }
  :host([data-theme="dark"]) {
    --skalpai-bg: #1a1a1a;
    --skalpai-fg: #f5f5f5;
    --skalpai-panel: #1f1f1f;
    --skalpai-input: #2a2a2a;
    --skalpai-border: rgba(255,255,255,.08);
    --skalpai-border-soft: rgba(255,255,255,.05);
    --skalpai-muted: rgba(255,255,255,.45);
    --skalpai-muted-soft: rgba(255,255,255,.06);
    --skalpai-muted-soft-hover: rgba(255,255,255,.1);
    --skalpai-disabled: rgba(255,255,255,.08);
    --skalpai-disabled-fg: rgba(255,255,255,.35);
  }
  *, *::before, *::after { box-sizing: border-box; }
  .fab {
    position: fixed;
    bottom: var(--skalpai-fab-inset-block);
    left: var(--skalpai-fab-inset-inline);
    z-index: 2147483646;
    display: inline-flex; align-items: center;
  }
  .btn-fab {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 8px 14px; border: 0; border-radius: 999px;
    background: var(--skalpai-fg); color: var(--skalpai-bg);
    font: inherit; font-size: 13px; font-weight: 500; cursor: pointer;
    box-shadow: 0 4px 12px rgba(0,0,0,.25);
    transition: opacity .15s;
  }
  .btn-fab:hover { opacity: .9; }
  .fab-hide {
    position: absolute; top: -7px; right: -7px;
    width: 20px; height: 20px; padding: 0;
    border: 1px solid var(--skalpai-border); border-radius: 50%;
    background: var(--skalpai-panel); color: var(--skalpai-muted);
    font-size: 13px; line-height: 1; cursor: pointer;
    box-shadow: 0 1px 4px rgba(0,0,0,.2);
    opacity: 0; transform: scale(.8);
    transition: opacity .15s, transform .15s, color .15s;
  }
  .fab:hover .fab-hide, .fab:focus-within .fab-hide { opacity: 1; transform: none; }
  .fab-hide:hover { color: var(--skalpai-fg); }
  .fab-tab {
    position: fixed;
    bottom: var(--skalpai-fab-inset-block);
    left: 0;
    z-index: 2147483646;
    width: 44px; height: 40px; padding: 0 0 0 6px; border: 0;
    border-radius: 0 999px 999px 0;
    background: var(--skalpai-fg); color: var(--skalpai-bg);
    font-size: 16px; line-height: 1; cursor: pointer;
    box-shadow: 0 4px 12px rgba(0,0,0,.25);
    opacity: .7; transform: translateX(-50%);
    transition: transform .2s, opacity .2s;
  }
  .fab-tab:hover, .fab-tab:focus-visible { opacity: 1; transform: none; }
  @media (hover: none) {
    .fab-hide { opacity: 1; transform: none; }
    .fab-tab { opacity: .9; transform: translateX(-30%); }
    .fab-tab:hover { transform: translateX(-30%); }
  }
  .panel {
    position: fixed;
    bottom: calc(var(--skalpai-fab-inset-block) + var(--skalpai-panel-gap));
    left: var(--skalpai-fab-inset-inline);
    z-index: 2147483647;
    width: 420px; max-width: calc(100vw - 32px);
    background: var(--skalpai-panel); color: var(--skalpai-fg);
    border: 1px solid var(--skalpai-border); border-radius: 12px;
    box-shadow: 0 8px 32px rgba(0,0,0,.35); overflow: hidden;
  }

  :host([placement="bottom-right"]) .fab,
  :host([placement="bottom-right"]) .panel {
    left: auto;
    right: var(--skalpai-fab-inset-inline);
  }
  :host([placement="bottom-right"]) .fab-hide { right: auto; left: -7px; }
  :host([placement="bottom-right"]) .fab-tab {
    left: auto; right: 0;
    padding: 0 6px 0 0;
    border-radius: 999px 0 0 999px;
    transform: translateX(50%);
  }
  :host([placement="bottom-right"]) .fab-tab:hover,
  :host([placement="bottom-right"]) .fab-tab:focus-visible { transform: none; }
  @media (hover: none) {
    :host([placement="bottom-right"]) .fab-tab,
    :host([placement="bottom-right"]) .fab-tab:hover { transform: translateX(30%); }
  }

  :host([placement="inline"]) {
    position: relative;
    display: inline-flex;
  }
  :host([placement="inline"]) .fab {
    position: static;
    width: 100%;
  }
  :host([placement="inline"]) .btn-fab {
    width: 100%;
    box-shadow: none;
  }
  :host([placement="inline"]) .panel {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 0;
    right: auto;
    max-width: min(420px, calc(100vw - 32px));
  }
  .head {
    display: flex; justify-content: space-between; align-items: center;
    padding: 14px 20px; border-bottom: 1px solid var(--skalpai-border-soft);
    font-size: 16px; font-weight: 600;
  }
  .close {
    background: none; border: 0; cursor: pointer; font-size: 18px;
    color: var(--skalpai-muted); padding: 2px 8px; border-radius: 4px; line-height: 1;
  }
  .close:hover { background: var(--skalpai-muted-soft); color: var(--skalpai-fg); }
  .body { padding: 16px 20px 20px; display: flex; flex-direction: column; gap: 14px; }
  .types { display: flex; gap: 6px; }
  .type {
    flex: 0 0 auto; padding: 8px 16px; border: 0; border-radius: 8px;
    background: var(--skalpai-muted-soft); color: var(--skalpai-fg);
    font-size: 13px; font-weight: 500; cursor: pointer;
    transition: background .15s;
  }
  .type:hover { background: var(--skalpai-muted-soft-hover); }
  .type[aria-pressed="true"] { background: var(--skalpai-fg); color: var(--skalpai-bg); }
  textarea {
    width: 100%; min-height: 150px; padding: 12px 14px;
    border: 1px solid var(--skalpai-border); border-radius: 8px;
    font: inherit; font-size: 14px; resize: vertical;
    background: var(--skalpai-input); color: var(--skalpai-fg);
  }
  textarea::placeholder { color: var(--skalpai-muted); }
  textarea:focus {
    outline: 2px solid var(--skalpai-accent);
    outline-offset: -1px; border-color: transparent;
  }
  .email {
    width: 100%; padding: 9px 12px;
    border: 1px solid var(--skalpai-border); border-radius: 8px;
    font: inherit; font-size: 13px;
    background: var(--skalpai-input); color: var(--skalpai-fg);
  }
  .email::placeholder { color: var(--skalpai-muted); }
  .email:focus {
    outline: 2px solid var(--skalpai-accent);
    outline-offset: -1px; border-color: transparent;
  }
  .email-hint { font-size: 11px; color: #f87171; margin-top: -6px; }
  .meta { font-size: 11px; color: var(--skalpai-muted); word-break: break-all; line-height: 1.5; }
  .capture-row { display: flex; align-items: center; gap: 8px; }
  .capture-btn {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 6px 10px; border: 1px solid var(--skalpai-border); border-radius: 8px;
    background: transparent; color: var(--skalpai-fg); font-size: 12px; cursor: pointer;
    transition: background .15s;
  }
  .capture-btn:hover { background: var(--skalpai-muted-soft); }
  .capture-btn:disabled { opacity: .5; cursor: not-allowed; }
  .preview {
    position: relative; display: inline-block;
    border: 1px solid var(--skalpai-border); border-radius: 8px; overflow: hidden;
  }
  .preview img { display: block; width: 64px; height: 48px; object-fit: cover; }
  .attach-list { display: flex; flex-wrap: wrap; gap: 6px; }
  .preview-remove {
    position: absolute; top: 2px; right: 2px;
    width: 18px; height: 18px; border-radius: 50%;
    border: 0; background: rgba(0,0,0,.7); color: #fff;
    font-size: 12px; line-height: 1; cursor: pointer; padding: 0;
  }
  .submit {
    width: 100%; padding: 10px; border: 0; border-radius: 8px;
    background: var(--skalpai-fg); color: var(--skalpai-bg);
    font-size: 13px; font-weight: 500; cursor: pointer;
    transition: opacity .15s;
  }
  .submit:hover:not(:disabled) { opacity: .9; }
  .submit:disabled {
    background: var(--skalpai-disabled); color: var(--skalpai-disabled-fg); cursor: not-allowed;
  }
  .err {
    padding: 8px 10px; background: rgba(239,68,68,.12); color: #f87171;
    font-size: 12px; border-radius: 6px;
  }
  .nudge {
    position: absolute; bottom: calc(100% + 10px); left: 0;
    padding: 8px 12px; border-radius: 10px; white-space: nowrap;
    background: var(--skalpai-accent); color: #fff;
    font-size: 13px; font-weight: 500; cursor: pointer;
    box-shadow: 0 4px 12px rgba(0,0,0,.25);
    animation: skalpai-pop .25s ease-out;
  }
  :host([placement="bottom-right"]) .nudge { left: auto; right: 0; }
  .btn-fab.nudging { outline: 2px solid var(--skalpai-accent); outline-offset: 2px; }
  @keyframes skalpai-pop { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .nudge { animation: none; } }
  .tabs { display: flex; gap: 4px; padding: 10px 20px 0; }
  .tab {
    padding: 6px 12px; border: 0; border-bottom: 2px solid transparent; background: none;
    color: var(--skalpai-muted); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer;
  }
  .tab[aria-selected="true"] { color: var(--skalpai-fg); border-bottom-color: var(--skalpai-accent); }
  .tab:focus-visible { outline: 2px solid var(--skalpai-accent); outline-offset: 2px; }
  .msgs {
    display: flex; flex-direction: column; gap: 8px;
    max-height: 320px; overflow-y: auto; font-size: 14px; line-height: 1.45;
  }
  .msg { padding: 8px 12px; border-radius: 10px; max-width: 85%; white-space: pre-wrap; overflow-wrap: anywhere; }
  .msg-user { align-self: flex-end; background: var(--skalpai-fg); color: var(--skalpai-bg); }
  .msg-assistant, .msg-support { align-self: flex-start; background: var(--skalpai-muted-soft); }
  .msg a { color: inherit; text-decoration: underline; }
  .help-intro, .help-pending, .help-notice { margin: 0; font-size: 13px; color: var(--skalpai-muted); }
  .help-form { display: flex; flex-direction: column; gap: 8px; }
  .help-form textarea { min-height: 64px; }
  .link {
    background: none; border: 0; padding: 0; font: inherit; color: inherit;
    text-decoration: underline; cursor: pointer;
  }
  .sr-only {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0;
  }
  .ok { padding: 28px 16px; text-align: center; font-size: 13px; color: var(--skalpai-muted); }
`;

// Lightweight client-side email check. The server re-validates before any
// reply is sent (contact_user), so this only guards the UX, not security.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!),
  );
}

const HTMLElementCtor: typeof HTMLElement =
  typeof HTMLElement !== 'undefined'
    ? HTMLElement
    : (class {} as unknown as typeof HTMLElement);

export class SkalpaiFeedbackElement extends HTMLElementCtor {
  static observedAttributes = ['api-key', 'endpoint', 'project-id', 'labels', 'lang', 'theme', 'user-email', 'placement', 'collapsed', 'help-app', 'help-endpoint', 'chat-endpoint'];

  private root: ShadowRoot;
  private open = false;
  private type: FeedbackType = 'idea';
  private message = '';
  private state: 'idle' | 'loading' | 'sent' | 'error' = 'idle';
  private errorMsg = '';
  private attachments: Array<{ blob: Blob; previewUrl: string; name: string }> = [];
  private capturing = false;
  private themeObserver: MutationObserver | null = null;
  private mqlDark: MediaQueryList | null = null;
  private source: FeedbackSource = 'manual';
  private context: Record<string, string> = {};
  private nudging = false;
  private nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  private recentClicks: Array<{ t: number; x: number; y: number }> = [];
  private tab: 'help' | 'feedback' = 'help';
  private helpUnavailable = false;
  private helpThread: HelpThread | null = null;
  private helpThreadApp = '';
  private helpDraft = '';
  private helpPending = false;
  private helpError: HelpErrorKind | null = null;
  private helpFailedMessage = '';
  private helpNotice: 'sign_in' | 'escalated' | null = null;
  private helpEscalating = false;
  private helpAnnounce = false;
  private roomTimer: ReturnType<typeof setInterval> | null = null;
  private roomPolling = false;

  getHelpToken: (() => Promise<string | null>) | null = null;
  /**
   * Sends the report in place of the page's fetch: a host whose page cannot
   * reach the endpoint with the person's session (a desktop webview on
   * another origin) carries the request itself.
   */
  submitFetch: typeof fetch | null = null;

  /**
   * Optional user email used as the reply-to identity. Pre-filled from the
   * `user-email` attribute (set by the host app for logged-in users) and
   * editable by the visitor. Left empty for anonymous feedback — the entry is
   * still recorded, but the project owner cannot reply by email.
   */
  userIdentifier = '';

  /** Whether the email field was edited/blurred — gates the invalid hint. */
  private emailTouched = false;

  get apiKey(): string {
    return this.getAttribute('api-key') ?? '';
  }
  set apiKey(v: string) {
    if (v) this.setAttribute('api-key', v);
    else this.removeAttribute('api-key');
  }

  get endpoint(): string {
    return this.getAttribute('endpoint') ?? '';
  }
  set endpoint(v: string) {
    if (v) this.setAttribute('endpoint', v);
    else this.removeAttribute('endpoint');
  }

  get projectId(): string {
    return this.getAttribute('project-id') ?? '';
  }
  set projectId(v: string) {
    if (v) this.setAttribute('project-id', v);
    else this.removeAttribute('project-id');
  }

  get lang(): FeedbackLang {
    return this.getAttribute('lang')?.toLowerCase().startsWith('en') ? 'en' : 'fr';
  }
  set lang(v: string) {
    this.setAttribute('lang', v);
  }

  get labels(): Labels {
    const base = LABELS_BY_LANG[this.lang];
    const raw = this.getAttribute('labels');
    if (!raw) return base;
    try {
      return { ...base, ...(JSON.parse(raw) as Partial<Labels>) };
    } catch {
      return base;
    }
  }
  set labels(v: string | Partial<Labels>) {
    const json = typeof v === 'string' ? v : JSON.stringify(v);
    this.setAttribute('labels', json);
  }

  get theme(): 'light' | 'dark' | 'auto' {
    const v = this.getAttribute('theme');
    return v === 'light' || v === 'dark' ? v : 'auto';
  }
  set theme(v: 'light' | 'dark' | 'auto' | null) {
    if (v && v !== 'auto') this.setAttribute('theme', v);
    else this.removeAttribute('theme');
  }

  get placement(): Placement {
    const v = this.getAttribute('placement');
    return v === 'bottom-right' || v === 'inline' ? v : 'bottom-left';
  }
  set placement(v: Placement | null) {
    if (v && v !== 'bottom-left') this.setAttribute('placement', v);
    else this.removeAttribute('placement');
  }

  get collapsed(): boolean {
    return this.hasAttribute('collapsed') && this.placement !== 'inline';
  }
  set collapsed(v: boolean) {
    if (v) this.setAttribute('collapsed', '');
    else this.removeAttribute('collapsed');
  }

  get helpApp(): string {
    return this.getAttribute('help-app') ?? '';
  }
  set helpApp(v: string) {
    if (v) this.setAttribute('help-app', v);
    else this.removeAttribute('help-app');
  }

  get helpEndpoint(): string {
    return this.getAttribute('help-endpoint') || DEFAULT_HELP_ENDPOINT;
  }
  set helpEndpoint(v: string) {
    if (v) this.setAttribute('help-endpoint', v);
    else this.removeAttribute('help-endpoint');
  }

  private get helpEnabled(): boolean {
    return !!this.helpApp && !this.helpUnavailable;
  }

  private get thread(): HelpThread {
    if (!this.helpThread || this.helpThreadApp !== this.helpApp) {
      this.helpThread = loadThread(this.helpApp);
      this.helpThreadApp = this.helpApp;
    }
    return this.helpThread;
  }

  private get helpConfig() {
    return { endpoint: this.helpEndpoint, app: this.helpApp };
  }

  get chatEndpoint(): string {
    return this.getAttribute('chat-endpoint') || DEFAULT_CHAT_ENDPOINT;
  }
  set chatEndpoint(v: string) {
    if (v) this.setAttribute('chat-endpoint', v);
    else this.removeAttribute('chat-endpoint');
  }

  // The host's getHelpToken is read lazily, so a host may assign it late; the
  // token it returns is kept until a minute before its end.
  private readonly helpTokens = new HelpTokenSource(async () => (this.getHelpToken ? this.getHelpToken() : null));

  private async pollRoom(): Promise<void> {
    const thread = this.thread;
    const room = thread.room;
    if (!room || this.roomPolling || !this.open || this.tab !== 'help') return;
    this.roomPolling = true;
    try {
      const { posts, token } = await this.helpTokens.call(async (t) => ({
        posts: await listRoomPosts({ endpoint: this.chatEndpoint }, t, room),
        token: t,
      }));
      const { messages, lastSeq } = supportReplies(posts, subjectOf(token), thread.lastSeq ?? 0);
      if (lastSeq === thread.lastSeq) return;
      thread.lastSeq = lastSeq;
      if (messages.length) {
        thread.messages.push(...messages);
        this.helpAnnounce = true;
      }
      saveThread(this.helpApp, thread);
      if (messages.length) this.render();
    } catch {
      // the next tick retries; a lost poll only delays a reply
    } finally {
      this.roomPolling = false;
    }
  }

  hide(): void {
    this.collapsed = true;
  }

  show(): void {
    this.collapsed = false;
  }

  openPanel(options: OpenFeedbackOptions = {}): void {
    this.stopNudge();
    if (this.collapsed) this.setCollapsed(false);
    if (options.type || (options.source && options.source !== 'manual')) this.tab = 'feedback';
    if (options.type) this.type = options.type;
    if (options.message !== undefined) this.message = options.message;
    this.source = options.source ?? 'manual';
    this.context = options.context ?? {};
    if (this.state !== 'loading') this.state = 'idle';
    this.open = true;
    this.render();
  }

  nudge(): void {
    if (this.open || this.nudging || this.placement === 'inline') return;
    if (this.readStoredCollapse()) return;
    try {
      if (sessionStorage.getItem(NUDGE_SESSION_KEY)) return;
      sessionStorage.setItem(NUDGE_SESSION_KEY, '1');
    } catch {
      // storage unavailable: nudge anyway, the in-memory flag still limits repeats
    }
    if (this.collapsed) this.collapsed = false;
    this.nudging = true;
    this.render();
    this.nudgeTimer = setTimeout(() => this.stopNudge(), NUDGE_DURATION_MS);
  }

  private stopNudge(): void {
    if (this.nudgeTimer) clearTimeout(this.nudgeTimer);
    this.nudgeTimer = null;
    if (!this.nudging) return;
    this.nudging = false;
    this.render();
  }

  private onOpenEvent = (e: Event): void => {
    this.openPanel((e as CustomEvent<OpenFeedbackOptions>).detail ?? {});
  };

  private onNudgeEvent = (): void => this.nudge();

  private onDocumentClick = (e: MouseEvent): void => {
    if (e.composedPath().includes(this)) return;
    const now = e.timeStamp;
    this.recentClicks = this.recentClicks.filter((c) => now - c.t < RAGE_CLICK_WINDOW_MS);
    this.recentClicks.push({ t: now, x: e.clientX, y: e.clientY });
    const [first] = this.recentClicks;
    const clustered = this.recentClicks.every(
      (c) => Math.hypot(c.x - first.x, c.y - first.y) < RAGE_CLICK_RADIUS_PX,
    );
    if (this.recentClicks.length >= RAGE_CLICK_COUNT && clustered) {
      this.recentClicks = [];
      this.nudge();
    }
  };

  private get collapseStorageKey(): string {
    return COLLAPSE_STORAGE_PREFIX + (this.projectId || 'default');
  }

  private readStoredCollapse(): boolean {
    try {
      return localStorage.getItem(this.collapseStorageKey) === '1';
    } catch {
      return false;
    }
  }

  private writeStoredCollapse(collapsed: boolean): void {
    try {
      if (collapsed) localStorage.setItem(this.collapseStorageKey, '1');
      else localStorage.removeItem(this.collapseStorageKey);
    } catch {
      // storage unavailable (private mode, blocked): the choice lasts for this page only
    }
  }

  private setCollapsed(collapsed: boolean): void {
    this.writeStoredCollapse(collapsed);
    this.collapsed = collapsed;
  }

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
  }

  connectedCallback(): void {
    const presetEmail = this.getAttribute('user-email');
    if (presetEmail && !this.userIdentifier) this.userIdentifier = presetEmail;
    if (!this.hasAttribute('collapsed') && this.readStoredCollapse()) this.setAttribute('collapsed', '');
    this.applyTheme();
    this.setupThemeWatchers();
    this.render();
    document.addEventListener('keydown', this.onKey);
    document.addEventListener('click', this.onDocumentClick, true);
    window.addEventListener(OPEN_EVENT, this.onOpenEvent);
    window.addEventListener(NUDGE_EVENT, this.onNudgeEvent);
    this.roomTimer = setInterval(() => void this.pollRoom(), ROOM_POLL_MS);
  }

  disconnectedCallback(): void {
    document.removeEventListener('keydown', this.onKey);
    document.removeEventListener('click', this.onDocumentClick, true);
    window.removeEventListener(OPEN_EVENT, this.onOpenEvent);
    window.removeEventListener(NUDGE_EVENT, this.onNudgeEvent);
    if (this.roomTimer) clearInterval(this.roomTimer);
    this.roomTimer = null;
    this.stopNudge();
    this.themeObserver?.disconnect();
    this.themeObserver = null;
    this.mqlDark?.removeEventListener('change', this.applyTheme);
    this.mqlDark = null;
  }

  attributeChangedCallback(name: string): void {
    if (name === 'theme') {
      this.applyTheme();
      return;
    }
    if (name === 'user-email') {
      const v = this.getAttribute('user-email');
      // Only adopt the attribute as long as the visitor hasn't typed their own.
      if (v && !this.emailTouched) this.userIdentifier = v;
    }
    if (name === 'collapsed') {
      if (this.collapsed) this.open = false;
      this.dispatchEvent(
        new CustomEvent('skalpai-feedback-collapse', { detail: { collapsed: this.collapsed } }),
      );
    }
    if (name === 'help-app') {
      this.helpUnavailable = false;
      this.helpError = null;
      this.helpNotice = null;
    }
    if (this.root.firstChild) this.render();
  }

  private detectHostTheme(): 'light' | 'dark' {
    const prop = this.getAttribute('theme');
    if (prop === 'light' || prop === 'dark') return prop;

    if (typeof document === 'undefined') return 'light';
    const html = document.documentElement;
    const body = document.body;

    // Tailwind / shadcn / HeadlessUI / Radix Themes / daisyUI / Nuxt
    if (html.classList.contains('dark') || body?.classList.contains('dark')) return 'dark';

    // Mantine
    const mantine = html.getAttribute('data-mantine-color-scheme');
    if (mantine === 'dark') return 'dark';
    if (mantine === 'light') return 'light';

    // Bootstrap 5.3+, daisyUI, Chakra, generic data-theme
    const dt = html.getAttribute('data-theme') || html.getAttribute('data-bs-theme');
    if (dt) {
      if (/dark|night|black/i.test(dt)) return 'dark';
      if (/light|day/i.test(dt)) return 'light';
    }

    // System fallback
    return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }

  private applyTheme = (): void => {
    const theme = this.detectHostTheme();
    if (this.getAttribute('data-theme') !== theme) {
      this.setAttribute('data-theme', theme);
    }
  };

  private setupThemeWatchers(): void {
    if (typeof window === 'undefined') return;
    this.themeObserver = new MutationObserver(() => this.applyTheme());
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'data-bs-theme', 'data-mantine-color-scheme'],
    });
    if (document.body) {
      this.themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    this.mqlDark = matchMedia('(prefers-color-scheme: dark)');
    this.mqlDark.addEventListener('change', this.applyTheme);
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.open) {
      this.open = false;
      this.render();
    }
  };

  private async compressImage(
    source: Blob | HTMLCanvasElement,
    mime: 'image/jpeg' | 'image/webp' = 'image/jpeg',
    quality: number = COMPRESS_QUALITY,
    maxDim: number = COMPRESS_MAX_DIMENSION,
  ): Promise<Blob | null> {
    let width: number;
    let height: number;
    let drawSource: CanvasImageSource;
    let cleanup: (() => void) | null = null;

    if (source instanceof HTMLCanvasElement) {
      width = source.width;
      height = source.height;
      drawSource = source;
    } else {
      const url = URL.createObjectURL(source);
      cleanup = () => URL.revokeObjectURL(url);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = () => reject(new Error('image decode failed'));
          i.src = url;
        });
        width = img.naturalWidth;
        height = img.naturalHeight;
        drawSource = img;
      } catch (err) {
        cleanup();
        throw err;
      }
    }

    const ratio = Math.min(1, maxDim / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * ratio));
    const targetH = Math.max(1, Math.round(height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      cleanup?.();
      return null;
    }
    // Flatten transparency to white for JPEG output.
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(drawSource, 0, 0, targetW, targetH);
    cleanup?.();
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), mime, quality),
    );
  }

  private async captureScreenshot(): Promise<void> {
    if (this.capturing) return;
    this.capturing = true;
    this.render();
    const prevVisibility = this.style.visibility;
    this.style.visibility = 'hidden';
    const restore = (): void => {
      if (prevVisibility) this.style.visibility = prevVisibility;
      else this.style.removeProperty('visibility');
    };
    try {
      const html2canvasMod = await import('html2canvas-pro');
      const html2canvas = html2canvasMod.default;
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const capturePromise = html2canvas(document.body, {
        backgroundColor: null,
        useCORS: true,
        logging: false,
        scale: Math.min(window.devicePixelRatio || 1, 2),
      });
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('capture timeout')), 15000);
      });
      const canvas = await Promise.race([capturePromise, timeoutPromise]);
      const blob = await this.compressImage(canvas, 'image/jpeg');
      if (!blob) throw new Error('capture failed');
      this.addAttachment(blob, 'screenshot.jpg');
    } catch (err) {
      this.errorMsg = err instanceof Error ? err.message : 'capture failed';
      this.state = 'error';
    } finally {
      restore();
      this.capturing = false;
      this.render();
    }
  }

  private addAttachment(blob: Blob, name: string): void {
    if (this.attachments.length >= MAX_ATTACHMENTS) {
      this.errorMsg = `Max ${MAX_ATTACHMENTS} pieces jointes`;
      this.state = 'error';
      return;
    }
    if (!ALLOWED_MIME.includes(blob.type)) {
      this.errorMsg = 'Type de fichier non supporté';
      this.state = 'error';
      return;
    }
    if (blob.size > MAX_ATTACHMENT_BYTES) {
      this.errorMsg = `Fichier trop volumineux (max ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} Mo)`;
      this.state = 'error';
      return;
    }
    const previewUrl = URL.createObjectURL(blob);
    this.attachments.push({ blob, previewUrl, name });
  }

  private removeAttachment(index: number): void {
    const att = this.attachments[index];
    if (att) URL.revokeObjectURL(att.previewUrl);
    this.attachments.splice(index, 1);
    this.render();
  }

  private clearAttachments(): void {
    for (const a of this.attachments) URL.revokeObjectURL(a.previewUrl);
    this.attachments = [];
  }

  private async onFilesPicked(files: FileList | null): Promise<void> {
    if (!files) return;
    for (const f of Array.from(files)) {
      let blob: Blob = f;
      let name = f.name;
      const isCompressible =
        f.type === 'image/png' || f.type === 'image/jpeg' || f.type === 'image/webp';
      if (isCompressible && f.size > COMPRESS_THRESHOLD_BYTES) {
        try {
          const compressed = await this.compressImage(f, 'image/jpeg');
          if (compressed && compressed.size < f.size) {
            blob = compressed;
            name = name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg';
          }
        } catch {
          // fall through with the original blob; addAttachment will reject if too large
        }
      }
      this.addAttachment(blob, name);
    }
    this.render();
  }

  private async submit(): Promise<void> {
    if (!this.message.trim() || !this.endpoint || !this.projectId) {
      this.state = 'error';
      this.errorMsg = 'widget misconfigured';
      this.render();
      return;
    }
    this.state = 'loading';
    this.render();
    try {
      const url = `${this.endpoint.replace(/\/$/, '')}/api/projects/${encodeURIComponent(this.projectId)}/issues/submit`;
      const form = new FormData();
      form.append('type', this.type);
      form.append('message', this.message + formatContext(this.context));
      form.append('source', this.source);
      if (Object.keys(this.context).length) form.append('context', JSON.stringify(this.context));
      form.append('url', location.pathname);
      form.append('device', window.innerWidth < 768 ? 'mobile' : 'desktop');
      form.append('user_identifier', this.userIdentifier);
      for (const a of this.attachments) {
        form.append('attachments', a.blob, a.name);
      }
      const res = await (this.submitFetch ?? fetch)(url, {
        method: 'POST',
        headers: this.apiKey ? { 'x-api-key': this.apiKey } : {},
        body: form,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.state = 'sent';
      this.message = '';
      this.type = 'idea';
      this.source = 'manual';
      this.context = {};
      this.emailTouched = false;
      this.clearAttachments();
      this.render();
      this.dispatchEvent(new CustomEvent('skalpai-feedback-sent'));
      setTimeout(() => {
        this.open = false;
        this.state = 'idle';
        this.render();
      }, 1500);
    } catch (err) {
      this.state = 'error';
      this.errorMsg = err instanceof Error ? err.message : 'Error';
      this.render();
    }
  }

  private async sendHelp(text: string): Promise<void> {
    const message = text.trim();
    if (!message || this.helpPending || !this.helpEnabled) return;
    const app = this.helpApp;
    const thread = this.thread;
    if (this.helpFailedMessage !== message) thread.messages.push({ role: 'user', text: message });
    this.helpDraft = '';
    this.helpPending = true;
    this.helpError = null;
    this.helpFailedMessage = '';
    saveThread(app, thread);
    this.render();
    if (thread.room) {
      await this.sendToRoom(thread.room, message);
      return;
    }
    try {
      const res = await sendHelpTurn(this.helpConfig, {
        ...(thread.conversationId ? { conversation_id: thread.conversationId } : {}),
        visitor_id: visitorId(app),
        message,
      });
      thread.conversationId = res.conversation_id;
      thread.messages.push({ role: 'assistant', text: res.reply });
      saveThread(app, thread);
      this.helpAnnounce = true;
    } catch (err) {
      const kind = err instanceof HelpError ? err.kind : 'network';
      if (kind === 'unavailable') {
        this.helpUnavailable = true;
        this.tab = 'feedback';
      } else {
        this.helpError = kind;
        this.helpFailedMessage = message;
      }
    } finally {
      this.helpPending = false;
      this.render();
    }
  }

  private async escalate(): Promise<void> {
    if (this.helpEscalating) return;
    const conversationId = this.thread.conversationId;
    if (!conversationId) return;
    if (!(await this.helpTokens.token())) {
      this.helpNotice = 'sign_in';
      this.render();
      return;
    }
    this.helpEscalating = true;
    this.helpError = null;
    this.render();
    try {
      const res = await this.helpTokens.call((token) =>
        escalateHelp(this.helpConfig, token, {
          conversation_id: conversationId,
          visitor_id: visitorId(this.helpApp),
          reason: this.thread.messages.filter((m) => m.role === 'user').at(-1)?.text ?? '',
        }),
      );
      this.helpNotice = 'escalated';
      this.thread.room = res.room;
      this.thread.lastSeq = 0;
      saveThread(this.helpApp, this.thread);
      this.dispatchEvent(
        new CustomEvent<HelpEscalatedDetail>(HELP_ESCALATED_EVENT, {
          bubbles: true,
          composed: true,
          detail: { room: res.room, uri: res.uri, conversation_id: conversationId },
        }),
      );
    } catch (err) {
      const kind = err instanceof HelpError ? err.kind : 'network';
      if (kind === 'unauthorized') this.helpNotice = 'sign_in';
      else if (kind === 'unavailable') {
        this.helpUnavailable = true;
        this.tab = 'feedback';
      } else this.helpError = kind;
    } finally {
      this.helpEscalating = false;
      this.render();
    }
  }

  private async sendToRoom(room: string, message: string): Promise<void> {
    try {
      await this.helpTokens.call((token) => postToRoom({ endpoint: this.chatEndpoint }, token, room, message));
    } catch (err) {
      const kind = err instanceof HelpError ? err.kind : 'network';
      if (kind === 'unauthorized') this.helpNotice = 'sign_in';
      else {
        this.helpError = kind;
        this.helpFailedMessage = message;
      }
    } finally {
      this.helpPending = false;
      this.render();
    }
  }

  private renderHelpBody(): string {
    const L = this.labels;
    const thread = this.thread;
    const canEscalate = !!thread.conversationId && !thread.room && this.helpNotice !== 'escalated';
    return `
      <div class="body help-body" role="tabpanel" id="skalpai-panel-help" aria-labelledby="skalpai-tab-help">
        <div class="msgs" aria-live="polite" aria-relevant="additions">
          ${thread.messages.length ? '' : `<p class="help-intro">${escapeHtml(L.help_intro)}</p>`}
        </div>
        ${this.helpPending ? `<div class="help-pending" role="status">${escapeHtml(L.help_pending)}</div>` : ''}
        ${
          this.helpError
            ? `<div class="err" role="alert">${escapeHtml(
                this.helpError === 'rate_limited' ? L.help_rate_limited : L.help_error,
              )}${
                this.helpFailedMessage
                  ? ` <button class="link help-retry" type="button">${escapeHtml(L.help_retry)}</button>`
                  : ''
              }</div>`
            : ''
        }
        ${
          this.helpNotice === 'sign_in'
            ? `<div class="help-notice" role="status">${escapeHtml(L.help_sign_in)}
                <button class="link help-go-feedback" type="button">${escapeHtml(L.help_go_feedback)}</button></div>`
            : this.helpNotice === 'escalated'
              ? `<div class="help-notice" role="status">${escapeHtml(L.help_escalated)}</div>`
              : ''
        }
        <form class="help-form">
          <textarea class="help-input" rows="2" placeholder="${escapeHtml(L.help_placeholder)}" aria-label="${escapeHtml(L.help_placeholder)}">${escapeHtml(this.helpDraft)}</textarea>
          <button class="submit help-send" type="submit" ${this.helpPending || !this.helpDraft.trim() ? 'disabled' : ''}>${escapeHtml(L.send)}</button>
        </form>
        ${
          canEscalate
            ? `<button class="capture-btn help-human" type="button" ${this.helpEscalating ? 'disabled' : ''}>${escapeHtml(
                this.helpEscalating ? L.help_escalating : L.help_human,
              )}</button>`
            : ''
        }
      </div>
    `;
  }

  private fillHelpMessages(): void {
    const box = this.root.querySelector<HTMLElement>('.msgs');
    if (!box) return;
    const L = this.labels;
    const messages = this.thread.messages;
    const announce = this.helpAnnounce;
    this.helpAnnounce = false;
    const build = (m: HelpThread['messages'][number]): HTMLElement => {
      const el = document.createElement('div');
      el.className = `msg msg-${m.role}`;
      const who = document.createElement('span');
      who.className = 'sr-only';
      who.textContent = `${m.role === 'user' ? L.help_you : m.role === 'support' ? m.who || L.help_support : L.help_assistant}: `;
      el.appendChild(who);
      for (const seg of linkify(m.text)) {
        if ('href' in seg) {
          const a = document.createElement('a');
          a.href = seg.href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = seg.text;
          el.appendChild(a);
        } else {
          el.appendChild(document.createTextNode(seg.text));
        }
      }
      return el;
    };
    const settled = announce ? messages.slice(0, -1) : messages;
    for (const m of settled) box.appendChild(build(m));
    if (announce && messages.length) {
      const last = messages[messages.length - 1];
      requestAnimationFrame(() => {
        if (box.isConnected) {
          box.appendChild(build(last));
          box.scrollTop = box.scrollHeight;
        }
      });
    }
    box.scrollTop = box.scrollHeight;
  }

  private bindHelp(): void {
    const input = this.root.querySelector<HTMLTextAreaElement>('.help-input');
    const send = this.root.querySelector<HTMLButtonElement>('.help-send');
    if (input) {
      input.addEventListener('input', () => {
        this.helpDraft = input.value;
        if (send) send.disabled = this.helpPending || !this.helpDraft.trim();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          void this.sendHelp(this.helpDraft);
        }
      });
      if (this.open && !this.helpPending) input.focus();
    }
    this.root.querySelector('.help-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.sendHelp(this.helpDraft);
    });
    this.root.querySelector('.help-retry')?.addEventListener('click', () => {
      void this.sendHelp(this.helpFailedMessage);
    });
    this.root.querySelector('.help-human')?.addEventListener('click', () => {
      void this.escalate();
    });
    this.root.querySelector('.help-go-feedback')?.addEventListener('click', () => this.selectTab('feedback'));
    this.fillHelpMessages();
  }

  private selectTab(tab: 'help' | 'feedback'): void {
    if (this.tab === tab) return;
    this.tab = tab;
    this.render();
    this.root.querySelector<HTMLElement>(`#skalpai-tab-${tab}`)?.focus();
  }

  private renderTabs(): string {
    const L = this.labels;
    const tab = (id: 'help' | 'feedback', label: string): string => `
      <button class="tab" type="button" role="tab" id="skalpai-tab-${id}" data-tab="${id}"
        aria-selected="${this.tab === id}" aria-controls="skalpai-panel-${id}" tabindex="${this.tab === id ? 0 : -1}">${escapeHtml(label)}</button>`;
    return `<div class="tabs" role="tablist">${tab('help', L.tab_help)}${tab('feedback', L.tab_feedback)}</div>`;
  }

  private bindTabs(): void {
    this.root.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
      btn.addEventListener('click', () => this.selectTab(btn.dataset.tab as 'help' | 'feedback'));
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          this.selectTab(this.tab === 'help' ? 'feedback' : 'help');
        }
      });
    });
  }

  private render(): void {
    const L = this.labels;
    const withHelp = this.helpEnabled;
    const helpTab = withHelp && this.tab === 'help';
    const device = window.innerWidth < 768 ? 'mobile' : 'desktop';

    if (this.collapsed) {
      this.root.innerHTML = `
        <style>${STYLES}</style>
        <button class="fab-tab" type="button" aria-label="${L.show}" title="${L.show}">
          <span aria-hidden="true">💬</span>
        </button>
      `;
      this.root.querySelector('.fab-tab')?.addEventListener('click', () => this.setCollapsed(false));
      return;
    }

    this.root.innerHTML = `
      <style>${STYLES}</style>
      <div class="fab">
        ${this.nudging ? `<div class="nudge" role="status">${L.nudge}</div>` : ''}
        <button class="btn-fab${this.nudging ? ' nudging' : ''}" type="button" aria-label="${L.title}" aria-expanded="${this.open}">
          <span aria-hidden="true">💬</span><span>${L.title}</span>
        </button>
        ${
          this.placement !== 'inline' && !this.open
            ? `<button class="fab-hide" type="button" aria-label="${L.hide}" title="${L.hide}">×</button>`
            : ''
        }
      </div>
      ${
        this.open
          ? `
        <div class="panel" role="dialog" aria-label="${L.title}">
          <div class="head">
            <span>${helpTab ? L.help_title : L.title}</span>
            <button class="close" type="button" aria-label="${L.close}">×</button>
          </div>
          ${withHelp ? this.renderTabs() : ''}
          ${
            helpTab
              ? this.renderHelpBody()
              : this.state === 'sent'
              ? `<div class="ok">${L.thanks}</div>`
              : `
            <form class="body"${withHelp ? ' role="tabpanel" id="skalpai-panel-feedback" aria-labelledby="skalpai-tab-feedback"' : ''}>
              ${this.state === 'error' ? `<div class="err">${escapeHtml(this.errorMsg)}</div>` : ''}
              <div class="types">
                ${(['idea', 'bug'] as FeedbackType[])
                  .map(
                    (t) => `
                  <button class="type" type="button" data-type="${t}" aria-pressed="${this.type === t}">${L[t]}</button>
                `,
                  )
                  .join('')}
              </div>
              <input class="email" type="email" inputmode="email" autocomplete="email"
                placeholder="${L.email_placeholder}" value="${escapeHtml(this.userIdentifier)}" />
              ${
                this.emailTouched && this.userIdentifier.trim() && !EMAIL_RE.test(this.userIdentifier.trim())
                  ? `<div class="email-hint">${L.email_invalid}</div>`
                  : ''
              }
              <textarea placeholder="${this.type === 'bug' ? L.placeholder_bug : L.placeholder}" rows="5">${escapeHtml(this.message)}</textarea>
              <div class="capture-row">
                <button class="capture-btn" type="button" ${this.capturing ? 'disabled' : ''} aria-label="${L.capture}">
                  <span aria-hidden="true">📷</span>
                  <span>${this.capturing ? L.capturing : L.capture}</span>
                </button>
                <button class="capture-btn attach-btn" type="button" aria-label="${L.attach}" ${this.attachments.length >= MAX_ATTACHMENTS ? 'disabled' : ''}>
                  <span aria-hidden="true">📎</span>
                  <span>${L.attach}</span>
                </button>
                <input class="file-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden />
              </div>
              ${
                this.attachments.length
                  ? `<div class="attach-list">
                      ${this.attachments
                        .map(
                          (a, i) => `<div class="preview">
                            <img src="${a.previewUrl}" alt="attachment ${i + 1}" />
                            <button class="preview-remove" type="button" data-index="${i}" aria-label="${L.remove_attachment}">×</button>
                          </div>`,
                        )
                        .join('')}
                    </div>`
                  : ''
              }
              <div class="meta">${device} · ${escapeHtml(location.pathname)}${
                Object.keys(this.context).length ? ` · ${L.context_attached}` : ''
              }</div>
              <button class="submit" type="submit" ${
                this.state === 'loading' || !this.message.trim() ? 'disabled' : ''
              }>
                ${this.state === 'loading' ? L.sending : L.send}
              </button>
            </form>
          `
          }
        </div>
      `
          : ''
      }
    `;

    if (withHelp && this.open) this.bindTabs();
    if (helpTab && this.open) this.bindHelp();

    this.root.querySelector('.btn-fab')?.addEventListener('click', () => {
      if (this.open) {
        this.open = false;
        this.render();
      } else {
        this.openPanel({ source: this.nudging ? 'nudge' : 'manual' });
      }
    });
    this.root.querySelector('.nudge')?.addEventListener('click', () => this.openPanel({ source: 'nudge' }));
    this.root.querySelector('.fab-hide')?.addEventListener('click', () => this.setCollapsed(true));
    this.root.querySelector('.close')?.addEventListener('click', () => {
      this.open = false;
      this.render();
    });
    this.root.querySelectorAll<HTMLButtonElement>('.type').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.type = btn.dataset.type as FeedbackType;
        this.render();
      });
    });
    const emailInput = this.root.querySelector<HTMLInputElement>('.email');
    if (emailInput) {
      emailInput.addEventListener('input', (e) => {
        this.userIdentifier = (e.target as HTMLInputElement).value;
        this.emailTouched = true;
      });
      // Re-render on blur so the invalid hint can appear without stealing focus
      // mid-typing.
      emailInput.addEventListener('blur', () => {
        if (this.emailTouched) this.render();
      });
    }
    const ta = this.root.querySelector<HTMLTextAreaElement>('form.body textarea');
    if (ta) {
      ta.addEventListener('input', (e) => {
        this.message = (e.target as HTMLTextAreaElement).value;
        const submit = this.root.querySelector<HTMLButtonElement>('.submit');
        if (submit) submit.disabled = !this.message.trim() || this.state === 'loading';
      });
      if (this.open && this.state === 'idle') ta.focus();
    }
    this.root.querySelector('form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.submit();
    });
    this.root
      .querySelector<HTMLButtonElement>('.capture-btn:not(.attach-btn)')
      ?.addEventListener('click', () => {
        void this.captureScreenshot();
      });
    const fileInput = this.root.querySelector<HTMLInputElement>('.file-input');
    this.root.querySelector<HTMLButtonElement>('.attach-btn')?.addEventListener('click', () => {
      fileInput?.click();
    });
    fileInput?.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement;
      this.onFilesPicked(target.files);
      target.value = '';
    });
    this.root.querySelectorAll<HTMLButtonElement>('.preview-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.index);
        if (!Number.isNaN(i)) this.removeAttachment(i);
      });
    });
  }
}

if (
  typeof window !== 'undefined' &&
  typeof customElements !== 'undefined' &&
  !customElements.get('skalpai-feedback')
) {
  customElements.define('skalpai-feedback', SkalpaiFeedbackElement);
}

declare global {
  interface HTMLElementTagNameMap {
    'skalpai-feedback': SkalpaiFeedbackElement;
  }
}
