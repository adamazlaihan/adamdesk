const express = require("express");
const http = require("http");
const os = require("os");
const { WebSocketServer } = require("ws");

const app = express();
app.use(express.static("public"));

// Bagi alamat IP rangkaian rumah supaya QR boleh dibuka di telefon (guna masa localhost sahaja)
app.get("/lan", (req, res) => {
  const all = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254."));

  const isPrivate = (ip) =>
    ip.startsWith("192.168.") ||
    ip.startsWith("10.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip);

  const pick = all.find((i) => isPrivate(i.address)) || all[0];
  res.json({ ip: pick ? pick.address : "localhost" });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const rooms = {}; // contoh: { "123456": { host: ws, viewer: ws } }

function makeCode() {
  let code;
  do {
    code = Math.floor(100000 + Math.random() * 900000).toString();
  } while (rooms[code]);
  return code;
}

wss.on("connection", (ws) => {
  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === "create") {
      const code = makeCode();
      rooms[code] = { host: ws, viewer: null };
      ws.code = code;
      ws.role = "host";
      ws.send(JSON.stringify({ type: "created", code }));
    } else if (msg.type === "join") {
      const room = rooms[msg.code];
      if (!room || room.viewer) {
        ws.send(JSON.stringify({ type: "error", message: "Kod salah atau bilik penuh" }));
        return;
      }
      room.viewer = ws;
      ws.code = msg.code;
      ws.role = "viewer";
      ws.send(JSON.stringify({ type: "joined" }));
      room.host.send(JSON.stringify({ type: "viewer-joined" }));
    } else if (["offer", "answer", "candidate"].includes(msg.type)) {
      const room = rooms[ws.code];
      if (!room) return;
      const other = ws.role === "host" ? room.viewer : room.host;
      if (other) other.send(JSON.stringify(msg));
    }
  });

  ws.on("close", () => {
    const room = rooms[ws.code];
    if (!room) return;
    const other = ws.role === "host" ? room.viewer : room.host;
    if (other) other.send(JSON.stringify({ type: "peer-left" }));
    if (ws.role === "host") delete rooms[ws.code];
    else room.viewer = null;
  });
});

// Render tentukan port sendiri melalui process.env.PORT
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("AdamDesk jalan di port " + PORT));