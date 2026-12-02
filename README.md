# AdamDesk

A browser-based screen sharing and remote control platform. The host shares their screen, the viewer enters a 6-digit code (or scans a QR code), and can see and control that PC from a computer or phone. Video, voice, chat and files flow directly between browsers using WebRTC.

**Live demo:** https://adamdesk.onrender.com

> Hosted on Render's free plan. If the site has been idle, the first request may take 30 to 60 seconds to wake up.

## Features

- Screen sharing with a 6-digit connection code
- Connect by scanning a QR code (automatic join)
- **Remote control**: mouse (move, click, drag, scroll) and keyboard
- Control from a phone: 1 finger to move and click, 2 fingers to scroll, on-screen keyboard
- Real-time text chat
- Two-way voice calls
- Peer-to-peer file transfer, split into 16 KB chunks
- Works across different networks (for example Wi-Fi to mobile data)
- HTTPS when deployed

## Tech stack

| Part | Technology |
|---|---|
| Signaling server | Node.js, Express, WebSocket (`ws`) |
| Peer-to-peer connection | WebRTC (`RTCPeerConnection`, `DataChannel`) |
| Client | Plain HTML, CSS, JavaScript |
| Control agent | Node.js, `@nut-tree-fork/nut-js` |
| QR code | qrcode.js |
| Deployment | Render, GitHub |

## How it works

The server is only a middleman (signaling) that introduces two browsers to each other. Once connected, video, voice, chat, files and control commands flow directly between the browsers over WebRTC.

```mermaid
sequenceDiagram
    participant H as Host
    participant S as Server (signaling)
    participant V as Viewer
    H->>S: create
    S-->>H: 6-digit code
    V->>S: join (code)
    S-->>H: viewer-joined
    H->>S: offer
    S->>V: offer
    V->>S: answer
    S->>H: answer
    H<<->>V: video, voice, chat, files, control (peer-to-peer)
```

## Remote control

For security reasons, a browser cannot move the mouse or type on the computer by itself. So the host runs an **agent**, a small Node.js program that does it.

```
Viewer (click/type) --DataChannel "control"--> Host browser --ws://127.0.0.1:4000--> Agent --> Real mouse & keyboard
```

Security measures:

- Control is **off by default**. The host must click **Benarkan kawalan** (Allow control) and can stop it at any time.
- The agent only listens on `127.0.0.1`, so other computers cannot connect to it directly.
- The agent checks the connection origin and only accepts commands from the AdamDesk site.
- Control stops automatically when the viewer leaves.

## Run locally

Requires Node.js.

```bash
git clone https://github.com/adamazlaihan/adamdesk.git
cd adamdesk
npm install
npm start
```

Open `http://localhost:3000`. For remote control, on the PC to be controlled:

```bash
cd agent
npm install
node agent.js
```

Then open AdamDesk, share your **Entire Screen**, and click **Benarkan kawalan** (Allow control).

## Project structure

```
adamdesk/
├── server.js        # signaling server (Express + WebSocket)
├── package.json
├── agent/
│   └── agent.js     # mouse and keyboard control agent
└── public/
    ├── index.html
    ├── style.css
    └── app.js       # WebRTC, chat, voice, files, control logic
```

## Current limitations

- The agent is only provided for Windows. Phones cannot be controlled.
- Control is most accurate when the host shares the entire screen (primary monitor only).
- Windows running as Administrator cannot be controlled unless the agent is also run as Administrator.
- One viewer per room.
- Uses a STUN server only. On very restrictive networks, the connection may fail without a TURN server.

## Roadmap

- [ ] TURN server for more reliable connections
- [ ] Session code expiry and a disconnect button
- [ ] Laser pointer to point at things on the host's screen
- [ ] Multi-monitor support

## Developer

Adam, Bachelor of Computer Science student (Computer Systems & Networking), Universiti Malaysia Pahang Al-Sultan Abdullah.
