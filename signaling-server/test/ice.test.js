const test = require("node:test");
const assert = require("node:assert/strict");
const { createIceProvider } = require("../ice");

const CF_ENV = {
  CLOUDFLARE_TURN_KEY_ID: "key-id",
  CLOUDFLARE_TURN_API_TOKEN: "k1-secret",
};

const CF_BODY = {
  iceServers: [
    { urls: ["stun:stun.cloudflare.com:3478"] },
    {
      urls: ["turn:turn.cloudflare.com:3478?transport=udp"],
      username: "u",
      credential: "c",
    },
  ],
};

function fakeFetch(response) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    if (response instanceof Error) throw response;
    return response;
  };
  impl.calls = calls;
  return impl;
}

const hasTurnUrl = (servers) =>
  servers.some((s) => [].concat(s.urls).some((u) => u.startsWith("turn")));

test("stun only when no env", async () => {
  const fetchImpl = fakeFetch(new Error("should not be called"));
  const { iceServers, hasTurn } = await createIceProvider({}, fetchImpl)();
  assert.equal(hasTurn, false);
  assert.equal(hasTurnUrl(iceServers), false);
  assert.ok(iceServers[0].urls.every((u) => u.startsWith("stun:")));
  assert.equal(fetchImpl.calls.length, 0);
});

test("static turn from env", async () => {
  const env = {
    TURN_URLS: "turn:turn.example.com:3478, turns:turn.example.com:5349",
    TURN_USERNAME: "user",
    TURN_CREDENTIAL: "pass",
  };
  const { iceServers, hasTurn } = await createIceProvider(env, fakeFetch())();
  assert.equal(hasTurn, true);
  assert.deepEqual(iceServers.at(-1), {
    urls: ["turn:turn.example.com:3478", "turns:turn.example.com:5349"],
    username: "user",
    credential: "pass",
  });
});

test("cloudflare response is used and cached", async () => {
  let clock = 0;
  const fetchImpl = fakeFetch({ ok: true, status: 201, json: async () => CF_BODY });
  const getIce = createIceProvider(CF_ENV, fetchImpl, () => clock);

  const first = await getIce();
  assert.equal(first.hasTurn, true);
  assert.deepEqual(first.iceServers.at(-1), CF_BODY.iceServers[1]);
  assert.equal(
    fetchImpl.calls[0].url,
    "https://rtc.live.cloudflare.com/v1/turn/keys/key-id/credentials/generate-ice-servers"
  );
  assert.equal(fetchImpl.calls[0].init.method, "POST");
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, "Bearer k1-secret");
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].init.body), { ttl: 86400 });

  clock += 60 * 60 * 1000;
  await getIce();
  assert.equal(fetchImpl.calls.length, 1, "served from cache within 12 h");

  clock += 12 * 60 * 60 * 1000;
  await getIce();
  assert.equal(fetchImpl.calls.length, 2, "refreshed after 12 h");
});

test("cloudflare failure falls back to stun", async () => {
  const fetchImpl = fakeFetch({ ok: false, status: 401, json: async () => ({}) });
  const { iceServers, hasTurn } = await createIceProvider(CF_ENV, fetchImpl)();
  assert.equal(hasTurn, false);
  assert.equal(hasTurnUrl(iceServers), false);
  assert.ok(iceServers.length >= 1);
});

test("cloudflare network error falls back to stun", async () => {
  const fetchImpl = fakeFetch(new Error("network down"));
  const { hasTurn } = await createIceProvider(CF_ENV, fetchImpl)();
  assert.equal(hasTurn, false);
});

test("TURN_URLS entries that are not turn: or turns: addresses are dropped", async () => {
  const getIceConfig = createIceProvider(
    {
      TURN_URLS: "turn.example.com:3478, turn:turn.example.com:3478 ,https://turn.example.com, turns:turn.example.com:5349",
      TURN_USERNAME: "user",
      TURN_CREDENTIAL: "pass",
    },
    fakeFetch(new Error("not used"))
  );
  const { iceServers, hasTurn } = await getIceConfig();
  assert.equal(hasTurn, true);
  assert.deepEqual(iceServers[1].urls, ["turn:turn.example.com:3478", "turns:turn.example.com:5349"]);
});

test("TURN_URLS with no usable address means no relay, not a broken list", async () => {
  const getIceConfig = createIceProvider(
    { TURN_URLS: "turn.example.com:3478", TURN_USERNAME: "user", TURN_CREDENTIAL: "pass" },
    fakeFetch(new Error("not used"))
  );
  const { iceServers, hasTurn } = await getIceConfig();
  assert.equal(hasTurn, false);
  assert.equal(iceServers.length, 1);
});
