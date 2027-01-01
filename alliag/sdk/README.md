# @lalternative/alliag-sdk

Tell Alliag what happens in a person's life with your app. Node 20+, Bun and Deno, no dependency.

It works with whatever signs your people in: Clerk, Auth0, Supabase, Better Auth, your own code. Call it on your server, where the account is opened. Never in a browser nor a phone: the key is secret, and the SDK refuses to start there.

```bash
pnpm add @lalternative/alliag-sdk
```

```ts
import { createAlliag } from '@lalternative/alliag-sdk'

const alliag = createAlliag({ apiKey: process.env.ALLIAG_API_KEY! })

await alliag
  .signedUp({ personId: user.id, email: user.email, name: user.name })
  .catch(console.warn)
```

The key is made in Alliag, on your product's page. Catch the error: a sign-up must not fail because Alliag is away.

| Call | When |
| --- | --- |
| `signedUp` | a person opened their account |
| `activated` | your app was of use to them for the first time |
| `purchased` | they paid once |
| `subscribed` | first payment of a subscription |
| `renewed` | each next payment that went through |
| `paymentFailed` | a payment failed |
| `canceled` | they stopped; `effectiveAt` is the end of their access |
| `track` | a moment of your own, named by you |
| `forget` | they deleted their account: Alliag erases them, for good |

## Your own moments

```ts
await alliag.track({ personId: user.id, moment: 'First mail sent', eventId: `first-mail-${user.id}` })
```

The name shows as is in the person's history. It changes neither their stage nor your figures: for those, use the calls above. Keep it for the moments that matter, not for each click, and never put what a person wrote in it. Without an `eventId`, each call is a new moment.

## Good to know

- `personId` is your own id for the person, always the same.
- `email` and `name` are accepted by every event. The last ones received are kept.
- Sending the same event twice counts once. A subscription event needs an `eventId`: give it the id of your payment provider's event.
- Amounts are in cents.
- What Alliag could not answer is sent again three times. Then an `AlliagError` is thrown; its `temporary` tells whether to try later.
