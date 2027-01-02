# @lalternative/skalpai-feedback-widget

Framework-agnostic feedback and help widget (Web Component).

## `getHelpToken`

The help tab sends the token `getHelpToken` returns as a Bearer to nakoda's
`/v1/help/{app}/escalate` and to messag's room API. It must return the token
minted for the widget (audiences `nakoda-support` and `messag-support`),
**never the host's session token**: the session's token is for the host's own
core, and nakoda refuses any other audience.

With `@lalternative/auth`, the host serves that token from a route of its web,
behind its session, with `auth.helpWidgetToken(headers)` (see the auth
README, "A token for the help widget"):

```ts
widget.getHelpToken = async () => {
  const res = await fetch("/api/help-token", { credentials: "same-origin" });
  return res.ok ? (await res.json()).token : null;
};
```

Return `null` when the person is signed out: the widget then asks them to sign
in.

## Bot guard (0.11)

When nakoda answers a message with `428`, the widget solves the challenge
served under `/v1/help/{app}/botguard/` and sends the message again. It loads
no script for that and the host has nothing to set up. A widget older than 0.11
cannot solve a challenge: the server only observes until the installed ones
are updated.

Solving needs `crypto.subtle`, which browsers only give to pages served over
https (or localhost). On a plain http page the widget cannot answer a
challenge: once the server enforces the guard, a visitor over the budget reads
"too many requests" there.
