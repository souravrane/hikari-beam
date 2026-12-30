# P2P File Sharing App

A modern, peer-to-peer file sharing application built with Next.js, WebRTC, and Socket.IO. Share files directly between browsers without uploading them to any server.

![P2P File Sharing](https://img.shields.io/badge/P2P-File%20Sharing-blue)
![Next.js](https://img.shields.io/badge/Next.js-14.2.0-black)
![WebRTC](https://img.shields.io/badge/WebRTC-Real%20Time-green)
![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue)

## ✨ Features

- **Direct transfer**: the file goes from one browser to the other over a WebRTC data channel. It is never uploaded.
- **One link**: pick a file, share the room link or its 8 character code.
- **Several receivers**: everyone who opens the link gets their own transfer, including people who join late.
- **Survives hiccups**: a dropped connection is repaired by itself and the download carries on from where it stopped. This also covers the sender reloading their page and picking the same file again.
- **Works in a background tab**: sending is paced by the data channel itself, not by timers the browser slows down.
- **Honest status**: the room shows whether the server is waking up, who is connected, whether data flows directly or through a relay, and "Delivered" only once the receiver has the whole file.
- **Relay support**: with a TURN service configured, people behind strict networks can connect too.

## 🏗️ Architecture

```
┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐
│   Sender        │    │  Signaling      │    │   Receiver      │
│   (browser)     │◄──►│  server         │◄──►│   (browser)     │
│                 │    │  (Socket.IO)    │    │                 │
└─────────────────┘    └─────────────────┘    └─────────────────┘
         │                                             │
         └──────────── WebRTC data channel ────────────┘
                  (direct, or through a TURN relay)
```

- **Signaling server** (`signaling-server/`): who is in which room, who is the sender, relaying connection setup messages, handing out STUN and TURN servers. See [its README](signaling-server/README.md).
- **Web app** (`p2p-share/`): Next.js 14, TypeScript, Tailwind CSS. The sender always opens the connection, one per receiver.
- **Transfer protocol**: 64 KiB binary frames with an 8 byte header (stream number and chunk index) plus small JSON control messages. The receiver accepts chunks strictly in order, acknowledges each one, and asks again from the next missing chunk after any interruption.

## 🚀 Quick Start

### Prerequisites

- **Node.js 18.17 or newer** to run the app. The web app's unit tests need Node 22.18 or newer.
- **A modern browser**: Chrome, Edge, Firefox or Safari.

### Start everything

```bash
git clone https://github.com/souravrane/hikari-beam.git
cd hikari-beam
chmod +x start.sh
./start.sh
```

Then open `http://localhost:3000`.

### Or start the two parts yourself

```bash
# Terminal 1: signaling server
cd signaling-server
npm install
npm start

# Terminal 2: web app
cd p2p-share
npm install
npm run dev
```

## 📖 How to Use

**Sending**

1. Open the app and choose a file (or drop one on the page).
2. Copy the link on the next screen and send it to the other person.
3. Keep the tab open until they show as "Delivered".

**Receiving**

1. Open the link, or type the 8 character code on the start page.
2. Press Download. The file is saved to your downloads folder when it is complete.

If the sender reloads their page, their browser asks them to pick the file again. Receivers keep what they already have and carry on.

## 🌐 Other devices and networks

- **Over the internet**: deploy both parts (see below) and share the link. Whether two people can connect directly depends on their routers. Configure a TURN relay on the signaling server so it also works on mobile data and strict office networks; the [server README](signaling-server/README.md) explains how.
- **Other devices on your own WiFi during development**: start the web app with `NEXT_PUBLIC_SIGNALING_SERVER=http://YOUR_IP:3001` and the server with `ALLOWED_ORIGINS=http://YOUR_IP:3000`, then open `http://YOUR_IP:3000` on the other device.

### When it does not connect

- "Waking the server": a free hosting plan puts the server to sleep, and the first visit can take up to a minute.
- "Couldn't connect" with the note that no relay is set up: the two networks block direct connections. Configure TURN.
- The status line at the top of a room always says what the app is waiting for.

## 🛠️ Development

### Project Structure

```
hikari-beam/
├── signaling-server/
│   ├── server.js          # HTTP + Socket.IO wiring
│   ├── rooms.js           # Room membership and sender seat
│   ├── ice.js             # STUN and TURN server list
│   └── test/              # node --test
├── p2p-share/
│   ├── app/
│   │   ├── page.tsx               # Start page
│   │   ├── r/[roomId]/page.tsx    # Room
│   │   └── components/            # DropZone, SenderView, ReceiverView, ...
│   ├── lib/
│   │   ├── room-client.ts   # Signaling, peer connections, recovery
│   │   ├── use-room.ts      # React hook around the room client
│   │   ├── protocol.ts      # Message and frame formats
│   │   ├── sender.ts        # Send loop with backpressure
│   │   ├── flow.ts          # Send window driven by acknowledgements
│   │   ├── assembler.ts     # In order chunk assembly
│   │   ├── offer.ts         # What a receiver does with a file announcement
│   │   ├── links.ts         # When a connection is closed or rebuilt
│   │   ├── people.ts        # Status line per receiver
│   │   └── __tests__/       # node --test
│   └── e2e/                 # Two browser transfer scenarios (headless Chrome)
└── start.sh
```

### Scripts

```bash
# signaling-server
npm start            # run the server
npm test             # unit and integration tests

# p2p-share
npm run dev          # development server
npm run build        # production build
npm start            # serve the production build
npm run lint
npm run type-check
npm test             # unit tests (Node 22.18+)
```

### Environment Variables

Web app (`p2p-share/.env.local`, see `.env.example`):

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SIGNALING_SERVER` | Signaling server address. Default `http://localhost:3001`. |
| `NEXT_PUBLIC_SITE_URL` | Public address of the site, for link previews. Optional. |
| `NEXT_PUBLIC_FORCE_RELAY` | `1` forces every connection through TURN, to check the relay works. |

Signaling server: `PORT`, `ALLOWED_ORIGINS` and the TURN settings, all described in [its README](signaling-server/README.md).

## 🚀 Deployment

The web app and the signaling server are deployed separately and must be updated together: an old web app cannot talk to a new server or the other way round.

```bash
# signaling server
cd signaling-server && npm ci --omit=dev && npm start

# web app (NEXT_PUBLIC_ values are read at build time)
cd p2p-share && npm ci && npm run build && npm start
```

See [DEPLOYMENT.md](DEPLOYMENT.md) for which service runs where, and [RENDER_DEPLOYMENT.md](RENDER_DEPLOYMENT.md) for the Render steps.

## Known limits

- Files are assembled in the receiver's memory before saving, so very large files (multiple GB) depend on the device.
- A receiver who reloads their page starts their download again.
- Without a TURN relay some pairs of networks cannot connect.

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feature-name`
3. Commit your changes: `git commit -am 'Add some feature'`
4. Push to the branch: `git push origin feature-name`
5. Submit a pull request

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- **WebRTC** for peer-to-peer communication
- **Socket.IO** for signaling server
- **Next.js** for the React framework
- **Tailwind CSS** for styling
- **TypeScript** for type safety

## Support

If you encounter any issues or have questions:

1. Check the [Issues](https://github.com/souravrane/hikari-beam/issues) page
2. Create a new issue with detailed information

---

**Happy File Sharing! 🎉**

_Built with ❤️ using modern web technologies_
