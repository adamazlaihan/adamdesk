const { WebSocketServer } = require("ws");
const { mouse, keyboard, Key, Button, screen, Point } = require("@nut-tree-fork/nut-js");

mouse.config.autoDelayMs = 0;
keyboard.config.autoDelayMs = 0;

// Hanya laman ini dibenarkan hantar arahan
const ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "https://adamdesk.onrender.com",
];

console.log("==========================================");
console.log("        AdamDesk Agent");
console.log("==========================================");

process.on("uncaughtException", (e) => {
  console.error("\nRalat:", e.message);
  console.error("Tekan Ctrl + C atau tutup tetingkap ini.");
});

const wss = new WebSocketServer({
  host: "127.0.0.1",
  port: 4000,
  verifyClient: ({ origin }) => ALLOWED_ORIGINS.includes(origin),
});

wss.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.log("Agent sudah berjalan di tetingkap lain. Tutup yang lama dahulu.");
  } else {
    console.error("Ralat server:", e.message);
  }
});

const BUTTONS = { 0: Button.LEFT, 1: Button.MIDDLE, 2: Button.RIGHT };

const SPECIAL = {
  Enter: Key.Enter,
  Backspace: Key.Backspace,
  Tab: Key.Tab,
  Escape: Key.Escape,
  Delete: Key.Delete,
  Home: Key.Home,
  End: Key.End,
  PageUp: Key.PageUp,
  PageDown: Key.PageDown,
  ArrowUp: Key.Up,
  ArrowDown: Key.Down,
  ArrowLeft: Key.Left,
  ArrowRight: Key.Right,
  " ": Key.Space,
};

const clamp01 = (n) => Math.min(1, Math.max(0, Number(n) || 0));

async function handle(m) {
  switch (m.t) {
    case "move": {
      const W = await screen.width();
      const H = await screen.height();
      await mouse.setPosition(
        new Point(Math.round(clamp01(m.x) * (W - 1)), Math.round(clamp01(m.y) * (H - 1)))
      );
      break;
    }
    case "down":
      if (BUTTONS[m.b] !== undefined) await mouse.pressButton(BUTTONS[m.b]);
      break;
    case "up":
      if (BUTTONS[m.b] !== undefined) await mouse.releaseButton(BUTTONS[m.b]);
      break;
    case "wheel": {
      const steps = Math.max(1, Math.min(20, Math.round(Math.abs(Number(m.dy) || 0) / 20)));
      if (m.dy > 0) await mouse.scrollDown(steps);
      else if (m.dy < 0) await mouse.scrollUp(steps);
      break;
    }
    case "text":
      if (typeof m.s === "string" && m.s.length <= 100) await keyboard.type(m.s);
      break;
    case "key": {
      const k = String(m.k);
      const mods = [];
      if (m.ctrl) mods.push(Key.LeftControl);
      if (m.alt) mods.push(Key.LeftAlt);
      if (m.shift && (SPECIAL[k] || m.ctrl || m.alt)) mods.push(Key.LeftShift);

      let main = SPECIAL[k];
      if (!main && k.length === 1 && /[a-z]/i.test(k)) main = Key[k.toUpperCase()];
      if (!main && k.length === 1 && /[0-9]/.test(k)) main = Key["Num" + k];

      if (main && (mods.length || SPECIAL[k])) {
        await keyboard.pressKey(...mods, main);
        await keyboard.releaseKey(...mods, main);
      } else if (k.length === 1) {
        await keyboard.type(k);
      }
      break;
    }
  }
}

wss.on("connection", (ws) => {
  console.log("[" + new Date().toLocaleTimeString() + "] Kawalan AKTIF.");
  let queue = Promise.resolve();
  let pending = 0;

  ws.on("message", (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== "string") return;
    if (m.t === "move" && pending > 3) return;
    pending++;
    queue = queue
      .then(() => handle(m))
      .catch((e) => console.error("Ralat:", e.message))
      .finally(() => pending--);
  });

  ws.on("close", () => console.log("[" + new Date().toLocaleTimeString() + "] Kawalan BERHENTI."));
});

wss.on("listening", () => {
  console.log("");
  console.log("Agent sedia. Jangan tutup tetingkap ini.");
  console.log("");
  console.log("Seterusnya: buka AdamDesk di browser, kongsi skrin,");
  console.log("dan klik 'Benarkan kawalan'.");
  console.log("");
  console.log("Untuk berhenti: tutup tetingkap ini.");
});