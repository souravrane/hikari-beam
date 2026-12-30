// ICE server configuration handed to browsers when they join a room.
//
// STUN is always included. TURN (the relay that makes connections work behind
// strict NATs) comes from one of two places, both configured by env vars so
// credentials never ship in the frontend bundle:
//
//   Static:      TURN_URLS (comma separated), TURN_USERNAME, TURN_CREDENTIAL
//   Cloudflare:  CLOUDFLARE_TURN_KEY_ID, CLOUDFLARE_TURN_API_TOKEN
//                (short-lived credentials minted per 24 h, cached for 12 h)

const STUN = {
  urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"],
};

const CLOUDFLARE_TTL_SECONDS = 86400;
const CACHE_MS = 12 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5000;

const isRelay = (server) =>
  [].concat(server.urls || []).some((url) => /^turns?:/.test(url));

function staticTurn(env) {
  if (!env.TURN_URLS || !env.TURN_USERNAME || !env.TURN_CREDENTIAL) return [];
  const listed = env.TURN_URLS.split(",").map((u) => u.trim()).filter(Boolean);
  // A browser refuses the whole server list if one address is malformed, which
  // would break every room, so anything that is not a TURN address is left out.
  const urls = listed.filter((url) => /^turns?:\S+$/i.test(url));
  if (urls.length < listed.length) {
    console.error(
      "TURN_URLS: ignored entries that do not start with turn: or turns:",
      listed.filter((url) => !urls.includes(url)).join(", ")
    );
  }
  if (urls.length === 0) return [];
  return [{ urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL }];
}

async function cloudflareTurn(env, fetchImpl) {
  const url = `https://rtc.live.cloudflare.com/v1/turn/keys/${env.CLOUDFLARE_TURN_KEY_ID}/credentials/generate-ice-servers`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.CLOUDFLARE_TURN_API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ttl: CLOUDFLARE_TTL_SECONDS }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Cloudflare TURN responded ${response.status}`);
  }
  const body = await response.json();
  const servers = [].concat(body.iceServers || []);
  return servers.filter(isRelay);
}

function createIceProvider(env = process.env, fetchImpl = fetch, now = Date.now) {
  const useCloudflare = Boolean(
    env.CLOUDFLARE_TURN_KEY_ID && env.CLOUDFLARE_TURN_API_TOKEN
  );
  let cached = null; // { servers, at }

  return async function getIceConfig() {
    let relays = staticTurn(env);

    if (useCloudflare) {
      if (!cached || now() - cached.at >= CACHE_MS) {
        try {
          cached = { servers: await cloudflareTurn(env, fetchImpl), at: now() };
        } catch (error) {
          console.error("TURN credentials unavailable:", error.message);
          cached = null;
        }
      }
      if (cached) relays = relays.concat(cached.servers);
    }

    return { iceServers: [STUN, ...relays], hasTurn: relays.length > 0 };
  };
}

module.exports = { createIceProvider };
