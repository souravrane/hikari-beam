# Where everything is deployed

A one page reference for the cloud services this project uses. For step by
step Render instructions see [RENDER_DEPLOYMENT.md](RENDER_DEPLOYMENT.md).

## At a glance

| # | What | Where it runs | Code | Status |
| --- | --- | --- | --- | --- |
| 1 | Signaling server (Node + Socket.IO) | Render, web service `p2p-signaling-server`, Docker, free plan | `signaling-server/` | Live at `https://hikari-beam-backend.onrender.com` |
| 2 | Web app (Next.js) | Render, web service `hikari-beam-frontend`, Docker, free plan | `p2p-share/` | Public address: _fill in_ |
| 3 | TURN relay | Cloudflare Realtime TURN (or any other TURN provider) | no code, only keys | **Not set up yet** |
| 4 | STUN | Google and Cloudflare public servers | listed in `signaling-server/ice.js` | Nothing to deploy |
| 5 | Source and auto deploy | GitHub, `souravrane/file-drop`, branch `main` | whole repo | Render is set to redeploy on push to `main` |

Service names are the ones in the two `render.yaml` files; check them against
the Render dashboard. The git remote of this checkout is `souravrane/file-drop`
while the README and the app link to `souravrane/hikari-beam`; if the
repository was renamed, update the remote. The live services still run the code from `main`. The
reliability rewrite and new design on branch `bug/ui-formatting` reach them
only after that branch is merged and both services redeploy.

File data never passes through services 1 or 2. It goes browser to browser,
or through the TURN relay (3) when the two networks block a direct path.

## 1. Signaling server on Render

- Config: `signaling-server/render.yaml`, `signaling-server/Dockerfile`
- Health check: `https://hikari-beam-backend.onrender.com/health`
- Environment variables (Render dashboard, service, Environment):

| Variable | Value | Needed |
| --- | --- | --- |
| `NODE_ENV` | `production` | yes |
| `PORT` | `3001` | yes |
| `CLOUDFLARE_TURN_KEY_ID` | from Cloudflare, see section 3 | for TURN, option A |
| `CLOUDFLARE_TURN_API_TOKEN` | from Cloudflare, see section 3 | for TURN, option A |
| `TURN_URLS` | for example `turn:host:3478,turns:host:5349` | for TURN, option B |
| `TURN_USERNAME` | from the TURN provider | for TURN, option B |
| `TURN_CREDENTIAL` | from the TURN provider | for TURN, option B |
| `ALLOWED_ORIGINS` | the web app's address, only if it is not on `onrender.com`, `vercel.app`, `netlify.app`, `railway.app` or `herokuapp.com` | only with a custom domain |

- The free plan sleeps after 15 minutes without traffic and takes 10 to 60
  seconds to wake. The app shows "Waking the server" meanwhile. A paid
  instance removes the wait.

## 2. Web app on Render

- Config: `p2p-share/render.yaml`, `p2p-share/Dockerfile`, `p2p-share/.env.production`
- Environment variables. These are read when the app is **built**, so change
  them in `p2p-share/.env.production` (or the Render dashboard) and redeploy:

| Variable | Value | Needed |
| --- | --- | --- |
| `NEXT_PUBLIC_SIGNALING_SERVER` | `wss://hikari-beam-backend.onrender.com` | yes |
| `NEXT_PUBLIC_SITE_URL` | the web app's public address | optional, for link previews |
| `NEXT_PUBLIC_FORCE_RELAY` | `1` | only temporarily, to test the TURN relay |

## 3. TURN relay (to do)

Without a relay, people on mobile data and many office or university
networks get "Couldn't connect". Pick one option.

**Option A, Cloudflare Realtime TURN**

1. Cloudflare dashboard, Realtime, TURN: create a TURN key.
2. Copy the key id and the API token.
3. Add them to the signaling server on Render as `CLOUDFLARE_TURN_KEY_ID`
   and `CLOUDFLARE_TURN_API_TOKEN`.

**Option B, any other TURN service** (Metered, Twilio, your own coturn)

1. Get the TURN addresses, a username and a credential from the provider.
2. Add them to the signaling server on Render as `TURN_URLS`,
   `TURN_USERNAME` and `TURN_CREDENTIAL`.

**Check it works**

1. After the service restarts, its log should say "TURN relay configured".
2. Build the web app once with `NEXT_PUBLIC_FORCE_RELAY=1` and send a file.
   The room should show "Relayed" next to the other person.
3. Remove `NEXT_PUBLIC_FORCE_RELAY` and redeploy.

## Rules to remember

- **Deploy 1 and 2 together.** An old web app cannot talk to a new signaling
  server, or the other way round.
- Secrets (the TURN values) live only in the Render dashboard, never in the
  repository.
- Nothing else is needed: no database, no file storage, no queue.
