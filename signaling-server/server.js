const express = require("express");
const { createServer } = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const { RoomRegistry } = require("./rooms");
const { createIceProvider } = require("./ice");

const SWEEP_INTERVAL_MS = 5000;

const DEFAULT_ORIGINS = [
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
  /\.onrender\.com$/,
  /\.railway\.app$/,
  /\.vercel\.app$/,
  /\.netlify\.app$/,
  /\.herokuapp\.com$/,
];

function allowedOrigins(env) {
  const extra = (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  return [...DEFAULT_ORIGINS, ...extra];
}

function createSignalingServer({
  env = process.env,
  registry = new RoomRegistry(),
  getIceConfig = createIceProvider(env),
} = {}) {
  const app = express();
  const httpServer = createServer(app);
  const corsOptions = {
    origin: allowedOrigins(env),
    methods: ["GET", "POST"],
    credentials: true,
  };

  app.use(cors(corsOptions));
  const io = new Server(httpServer, { cors: corsOptions });

  const broadcast = (roomId) => {
    const state = registry.snapshot(roomId);
    if (state) io.to(roomId).emit("room-state", state);
  };

  io.on("connection", (socket) => {
    socket.on("join", async (payload, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      try {
        const { roomId, peerId, sessionId, hostToken, claimHost, peerKey } =
          payload || {};

        const before = registry.lookup(socket.id);
        const result = registry.join({
          roomId,
          peerId,
          sessionId,
          socketId: socket.id,
          hostToken: hostToken ?? null,
          claimHost: Boolean(claimHost),
          peerKey: peerKey ?? null,
        });
        if (!result.ok) {
          reply({ ok: false, error: result.error });
          return;
        }

        if (before && before.roomId !== roomId) {
          socket.leave(before.roomId);
          broadcast(before.roomId);
        }

        if (result.replacedSocketId) {
          const old = io.sockets.sockets.get(result.replacedSocketId);
          if (old) {
            old.emit("replaced");
            old.disconnect(true);
          }
        }

        socket.join(roomId);
        const { iceServers, hasTurn } = await getIceConfig();
        reply({
          ok: true,
          role: result.role,
          state: registry.snapshot(roomId),
          iceServers,
          hasTurn,
        });
        broadcast(roomId);
      } catch (error) {
        console.error("join failed:", error);
        reply({ ok: false, error: "Could not join the room" });
      }
    });

    socket.on("signal", (message) => {
      const sender = registry.lookup(socket.id);
      if (!sender || !message || typeof message.to !== "string") return;
      const target = registry.socketOf(sender.roomId, message.to);
      if (!target) return;
      io.to(target).emit("signal", { from: sender.peerId, data: message.data });
    });

    socket.on("leave", () => {
      const left = registry.leave(socket.id);
      if (!left) return;
      socket.leave(left.roomId);
      broadcast(left.roomId);
    });

    socket.on("disconnect", () => {
      const gone = registry.disconnect(socket.id);
      if (gone) broadcast(gone.roomId);
    });
  });

  app.get("/health", (req, res) => {
    res.json({ status: "ok", ...registry.stats(), uptime: process.uptime() });
  });

  const sweeper = setInterval(() => {
    registry.sweep().forEach(broadcast);
  }, SWEEP_INTERVAL_MS);
  sweeper.unref();

  const close = () =>
    new Promise((resolve) => {
      clearInterval(sweeper);
      io.close(() => resolve());
    });

  return { app, httpServer, io, registry, close };
}

if (require.main === module) {
  const PORT = process.env.PORT || 3001;
  const { httpServer } = createSignalingServer();
  httpServer.listen(PORT, () => {
    const hasTurn = Boolean(
      process.env.TURN_URLS || process.env.CLOUDFLARE_TURN_KEY_ID
    );
    console.log(`Signaling server listening on port ${PORT}`);
    console.log(
      hasTurn
        ? "TURN relay configured"
        : "No TURN relay configured: peers behind strict NATs will not connect"
    );
  });
}

module.exports = { createSignalingServer };
