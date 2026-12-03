const ws = new WebSocket(
  `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`
);

const statusEl = document.getElementById("status");
const codeDisplay = document.getElementById("codeDisplay");
const remoteVideo = document.getElementById("remoteVideo");
const remoteAudio = document.getElementById("remoteAudio");

let pc;
let localStream;
let dc; // chat
let fc; // file
let cc; // control
let incoming = null;
let micPromise;

// remote control state
let isHost = false;
let agent = null;
let allowControl = false;
let controlMode = false;
let rightNext = false;

const config = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

function send(obj) {
  ws.send(JSON.stringify(obj));
}

// ---------- Video: placeholder and live label ----------
remoteVideo.controls = false; // never use the native player (it blocks touch)
remoteVideo.addEventListener("playing", () => {
  document.getElementById("placeholder").style.display = "none";
  document.getElementById("sessionLabel").textContent = "Live";
});

// ---------- Microphone ----------
async function getMic() {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    statusEl.textContent = "Microphone blocked, voice disabled";
    return null;
  }
}

// ---------- Chat ----------
function addMessage(text, who) {
  const p = document.createElement("p");
  p.className = who;
  p.textContent = (who === "me" ? "Me: " : "Them: ") + text;
  const box = document.getElementById("messages");
  box.appendChild(p);
  box.scrollTop = box.scrollHeight;
}

function setupChannel(channel) {
  dc = channel;
  dc.onopen = () => {
    document.getElementById("chatBox").style.display = "block";
  };
  dc.onmessage = (e) => addMessage(e.data, "them");
}

document.getElementById("btnSend").onclick = () => {
  const input = document.getElementById("msgInput");
  const text = input.value.trim();
  if (!text || !dc || dc.readyState !== "open") return;
  dc.send(text);
  addMessage(text, "me");
  input.value = "";
};

document.getElementById("msgInput").onkeydown = (e) => {
  if (e.key === "Enter") document.getElementById("btnSend").click();
};

// ---------- Files ----------
const CHUNK = 16 * 1024;

function setupFileChannel(channel) {
  fc = channel;
  fc.binaryType = "arraybuffer";
  fc.bufferedAmountLowThreshold = 1024 * 1024;
  fc.onopen = () => {
    document.getElementById("fileBox").style.display = "block";
  };
  fc.onmessage = (e) => {
    if (typeof e.data === "string") {
      const meta = JSON.parse(e.data);
      if (meta.type === "meta") {
        incoming = { name: meta.name, size: meta.size, chunks: [], got: 0 };
      } else if (meta.type === "end" && incoming) {
        const blob = new Blob(incoming.chunks);
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = incoming.name;
        a.textContent = "Download: " + incoming.name;
        document.getElementById("fileLinks").appendChild(a);
        document.getElementById("fileStatus").textContent = "File received";
        incoming = null;
      }
    } else if (incoming) {
      incoming.chunks.push(e.data);
      incoming.got += e.data.byteLength;
      const pct = Math.round((incoming.got / incoming.size) * 100);
      document.getElementById("fileStatus").textContent =
        "Receiving " + incoming.name + ": " + pct + "%";
    }
  };
}

document.getElementById("btnFile").onclick = async () => {
  const file = document.getElementById("fileInput").files[0];
  const st = document.getElementById("fileStatus");
  if (!file || !fc || fc.readyState !== "open") return;

  fc.send(JSON.stringify({ type: "meta", name: file.name, size: file.size }));

  let offset = 0;
  while (offset < file.size) {
    if (fc.bufferedAmount > fc.bufferedAmountLowThreshold) {
      await new Promise((r) => {
        fc.onbufferedamountlow = () => {
          fc.onbufferedamountlow = null;
          r();
        };
      });
    }
    const buf = await file.slice(offset, offset + CHUNK).arrayBuffer();
    fc.send(buf);
    offset += buf.byteLength;
    st.textContent = "Sending: " + Math.round((offset / file.size) * 100) + "%";
  }
  fc.send(JSON.stringify({ type: "end" }));
  st.textContent = "File sent";
};

// ---------- Remote control: HOST side ----------
const controlStatus = document.getElementById("controlStatus");
const btnAllow = document.getElementById("btnAllow");

function connectAgent() {
  return new Promise((resolve) => {
    let opened = false;
    const a = new WebSocket("ws://127.0.0.1:4000");
    a.onopen = () => {
      opened = true;
      agent = a;
      resolve(true);
    };
    a.onerror = () => resolve(false);
    a.onclose = () => {
      agent = null;
      if (opened && allowControl) setAllow(false);
    };
  });
}

function setAllow(on) {
  allowControl = on;
  btnAllow.textContent = on ? "Stop control" : "Allow control";
  btnAllow.classList.toggle("on", on);
  controlStatus.textContent = on ? "Control: ON" : "Control: OFF";
  if (!on && agent) {
    const a = agent;
    agent = null;
    a.close();
  }
  if (cc && cc.readyState === "open") cc.send(JSON.stringify({ t: "state", allowed: on }));
}

btnAllow.onclick = async () => {
  if (allowControl) return setAllow(false);
  const ok = await connectAgent();
  if (!ok) {
    alert("The agent is not running. Start AdamDesk Agent (Mula.bat, or run: node agent.js) and try again.");
    return;
  }
  setAllow(true);
};

function setupControlChannel(channel) {
  cc = channel;
  cc.onopen = () => {
    if (isHost) {
      cc.send(JSON.stringify({ t: "state", allowed: allowControl }));
    } else {
      document.getElementById("viewerBar").style.display = "flex";
    }
  };
  cc.onmessage = (e) => {
    if (isHost) {
      // commands from the viewer: only forwarded to the agent when allowed
      if (allowControl && agent && agent.readyState === 1) agent.send(e.data);
    } else {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === "state") onHostState(m.allowed);
    }
  };
}

// ---------- Remote control: VIEWER side ----------
const btnControl = document.getElementById("btnControl");
const btnRight = document.getElementById("btnRight");
const btnKeyboard = document.getElementById("btnKeyboard");
const viewerStatus = document.getElementById("viewerStatus");
const kbInput = document.getElementById("kbInput");
const fsControl = document.getElementById("fsControl");
const fsRight = document.getElementById("fsRight");
let hostAllowed = false;

function onHostState(allowed) {
  hostAllowed = allowed;
  viewerStatus.textContent = allowed
    ? "Client allowed control. Press Start controlling PC."
    : "Client has not allowed control yet.";
  if (!allowed) setControlMode(false);
}

function setControlMode(on) {
  controlMode = on;
  btnControl.textContent = on ? "Stop controlling" : "Start controlling PC";
  btnControl.classList.toggle("on", on);
  fsControl.textContent = on ? "Stop" : "Control";
  fsControl.classList.toggle("on", on);
  remoteVideo.classList.toggle("controlling", on);
}

btnControl.onclick = () => {
  if (!hostAllowed) {
    viewerStatus.textContent = "Ask the client to press Allow control first.";
    return;
  }
  setControlMode(!controlMode);
};

function toggleRight() {
  rightNext = !rightNext;
  btnRight.classList.toggle("on", rightNext);
  fsRight.classList.toggle("on", rightNext);
}

function clearRight() {
  rightNext = false;
  btnRight.classList.remove("on");
  fsRight.classList.remove("on");
}

btnRight.onclick = toggleRight;
btnKeyboard.onclick = () => kbInput.focus();

// ---------- Fake fullscreen (touch and buttons keep working) ----------
const videoWrap = remoteVideo.closest(".video-wrap");

function toggleFs() {
  const on = videoWrap.classList.toggle("fs");
  document.body.style.overflow = on ? "hidden" : "";
}

document.getElementById("btnFullscreen").onclick = toggleFs;
document.getElementById("fsExit").onclick = toggleFs;
fsControl.onclick = () => btnControl.click();
fsRight.onclick = toggleRight;
document.getElementById("fsKeyboard").onclick = () => kbInput.focus();

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && videoWrap.classList.contains("fs") && !controlMode) toggleFs();
});

function sendCtl(obj) {
  if (controlMode && cc && cc.readyState === "open") cc.send(JSON.stringify(obj));
}

// convert screen coordinates to 0..1 (accounts for video letterboxing)
function norm(clientX, clientY) {
  const r = remoteVideo.getBoundingClientRect();
  const vw = remoteVideo.videoWidth;
  const vh = remoteVideo.videoHeight;
  if (!vw || !vh) return null;
  const scale = Math.min(r.width / vw, r.height / vh);
  const cw = vw * scale;
  const ch = vh * scale;
  const ox = r.left + (r.width - cw) / 2;
  const oy = r.top + (r.height - ch) / 2;
  const x = (clientX - ox) / cw;
  const y = (clientY - oy) / ch;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

// limit mouse moves to one per frame
let pendingMove = null;
function queueMove(p) {
  if (!p) return;
  if (!pendingMove) {
    requestAnimationFrame(() => {
      if (pendingMove) sendCtl({ t: "move", x: pendingMove.x, y: pendingMove.y });
      pendingMove = null;
    });
  }
  pendingMove = p;
}

// --- mouse (desktop) ---
remoteVideo.addEventListener("mousemove", (e) => {
  if (controlMode) queueMove(norm(e.clientX, e.clientY));
});
remoteVideo.addEventListener("mousedown", (e) => {
  if (!controlMode) return;
  e.preventDefault();
  const p = norm(e.clientX, e.clientY);
  if (p) sendCtl({ t: "move", x: p.x, y: p.y });
  sendCtl({ t: "down", b: e.button });
});
remoteVideo.addEventListener("mouseup", (e) => {
  if (!controlMode) return;
  e.preventDefault();
  sendCtl({ t: "up", b: e.button });
});
remoteVideo.addEventListener("contextmenu", (e) => {
  if (controlMode) e.preventDefault();
});
remoteVideo.addEventListener(
  "wheel",
  (e) => {
    if (!controlMode) return;
    e.preventDefault();
    sendCtl({ t: "wheel", dy: e.deltaY });
  },
  { passive: false }
);

// --- touch (phone): 1 finger = move/click/drag, 2 fingers = scroll ---
let touchButton = 0;
let touchDown = false;
let lastY2 = null;

remoteVideo.addEventListener(
  "touchstart",
  (e) => {
    if (!controlMode) return;
    e.preventDefault();
    if (e.touches.length === 1) {
      const t = e.touches[0];
      const p = norm(t.clientX, t.clientY);
      if (!p) return;
      touchButton = rightNext ? 2 : 0;
      if (rightNext) clearRight();
      sendCtl({ t: "move", x: p.x, y: p.y });
      sendCtl({ t: "down", b: touchButton });
      touchDown = true;
    } else if (e.touches.length === 2) {
      if (touchDown) {
        sendCtl({ t: "up", b: touchButton });
        touchDown = false;
      }
      lastY2 = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    }
  },
  { passive: false }
);

remoteVideo.addEventListener(
  "touchmove",
  (e) => {
    if (!controlMode) return;
    e.preventDefault();
    if (e.touches.length === 1 && touchDown) {
      const t = e.touches[0];
      queueMove(norm(t.clientX, t.clientY));
    } else if (e.touches.length === 2) {
      const y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      if (lastY2 !== null) sendCtl({ t: "wheel", dy: (lastY2 - y) * 3 });
      lastY2 = y;
    }
  },
  { passive: false }
);

remoteVideo.addEventListener("touchend", (e) => {
  if (!controlMode) return;
  e.preventDefault();
  if (touchDown) {
    sendCtl({ t: "up", b: touchButton });
    touchDown = false;
  }
  if (e.touches.length === 0) lastY2 = null;
});

// --- keyboard (desktop) ---
const MODIFIER_KEYS = ["Control", "Alt", "Shift", "Meta", "CapsLock"];
document.addEventListener("keydown", (e) => {
  if (!controlMode) return;
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return; // don't interfere with chat
  if (MODIFIER_KEYS.includes(e.key)) return;
  e.preventDefault();
  sendCtl({ t: "key", k: e.key, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
});

// --- keyboard (phone) ---
kbInput.addEventListener("input", (e) => {
  if (e.inputType === "deleteContentBackward") {
    sendCtl({ t: "key", k: "Backspace" });
  } else if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") {
    sendCtl({ t: "key", k: "Enter" });
  } else if (e.data) {
    sendCtl({ t: "text", s: e.data });
  }
  kbInput.value = "";
});
kbInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    sendCtl({ t: "key", k: "Enter" });
  } else if (e.key === "Backspace" && kbInput.value === "") {
    sendCtl({ t: "key", k: "Backspace" });
  }
});

// ---------- WebRTC ----------
function createPeer() {
  pc = new RTCPeerConnection(config);

  pc.onicecandidate = (e) => {
    if (e.candidate) send({ type: "candidate", candidate: e.candidate });
  };
  pc.ontrack = (e) => {
    if (e.track.kind === "video") {
      remoteVideo.srcObject = e.streams[0];
    } else if (e.track.kind === "audio") {
      remoteAudio.srcObject = e.streams[0];
    }
  };
  pc.onconnectionstatechange = () => {
    statusEl.textContent = "Status: " + pc.connectionState;
  };
  pc.ondatachannel = (e) => {
    if (e.channel.label === "chat") setupChannel(e.channel);
    else if (e.channel.label === "file") setupFileChannel(e.channel);
    else if (e.channel.label === "control") setupControlChannel(e.channel);
  };
}

document.getElementById("btnHost").onclick = async () => {
  try {
    localStream = await navigator.mediaDevices.getDisplayMedia({
      video: { cursor: "always" },
    });
  } catch (err) {
    statusEl.textContent = "Screen sharing was cancelled";
    return;
  }
  isHost = true;
  send({ type: "create" });
};

document.getElementById("btnJoin").onclick = () => {
  send({ type: "join", code: document.getElementById("codeInput").value.trim() });
};

// ---------- Messages from the server ----------
ws.onmessage = async (event) => {
  const msg = JSON.parse(event.data);

  switch (msg.type) {
    case "created": {
      codeDisplay.textContent = msg.code;
      statusEl.textContent = "Waiting for a viewer to connect...";
      document.getElementById("hostBar").style.display = "flex";
      let base = location.origin;
      if (location.hostname === "localhost") {
        const { ip } = await (await fetch("/lan")).json();
        base = `http://${ip}:${location.port}`;
      }
      const url = `${base}/?code=${msg.code}`;
      const qr = document.getElementById("qr");
      qr.innerHTML = "";
      new QRCode(qr, { text: url, width: 160, height: 160 });
      break;
    }
    case "joined": {
      createPeer();
      micPromise = getMic();
      statusEl.textContent = "Connecting...";
      break;
    }
    case "viewer-joined": {
      createPeer();
      setupChannel(pc.createDataChannel("chat"));
      setupFileChannel(pc.createDataChannel("file"));
      setupControlChannel(pc.createDataChannel("control"));
      localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
      const mic = await getMic();
      if (mic) mic.getTracks().forEach((t) => pc.addTrack(t, mic));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      send({ type: "offer", offer });
      break;
    }
    case "offer": {
      await pc.setRemoteDescription(msg.offer);
      const mic = await micPromise;
      if (mic) mic.getTracks().forEach((t) => pc.addTrack(t, mic));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({ type: "answer", answer });
      break;
    }
    case "answer": {
      await pc.setRemoteDescription(msg.answer);
      break;
    }
    case "candidate": {
      try {
        await pc.addIceCandidate(msg.candidate);
      } catch (err) {
        console.warn("Candidate failed:", err);
      }
      break;
    }
    case "error": {
      alert(msg.message);
      break;
    }
    case "peer-left": {
      statusEl.textContent = "The other person has left";
      if (isHost) setAllow(false);
      else setControlMode(false);
      break;
    }
  }
};

// ---------- Auto-join when opened from a QR link ----------
const autoCode = new URLSearchParams(location.search).get("code");
if (autoCode) {
  ws.addEventListener("open", () => send({ type: "join", code: autoCode }));
}