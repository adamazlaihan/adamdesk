const ws = new WebSocket(
  `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`
);

const statusEl = document.getElementById("status");
const codeDisplay = document.getElementById("codeDisplay");
const remoteVideo = document.getElementById("remoteVideo");
const remoteAudio = document.getElementById("remoteAudio");

let pc;
let localStream;
let dc; // data channel untuk chat
let micPromise; // mikrofon viewer, diminta awal supaya tak lambatkan jawapan

const config = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

function send(obj) {
  ws.send(JSON.stringify(obj));
}

// ---------- Mikrofon ----------
async function getMic() {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    statusEl.textContent = "Mikrofon tak dibenarkan, suara dimatikan";
    return null;
  }
}

// ---------- Chat ----------
function addMessage(text, who) {
  const p = document.createElement("p");
  p.className = who;
  p.textContent = (who === "me" ? "Saya: " : "Dia: ") + text;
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
  pc.ondatachannel = (e) => setupChannel(e.channel);
}

document.getElementById("btnHost").onclick = async () => {
  localStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
  send({ type: "create" });
};

document.getElementById("btnJoin").onclick = () => {
  send({ type: "join", code: document.getElementById("codeInput").value.trim() });
};

// ---------- Mesej dari server ----------
ws.onmessage = async (event) => {
  const msg = JSON.parse(event.data);

  switch (msg.type) {
    case "created": {
      codeDisplay.textContent = msg.code;
      statusEl.textContent = "Menunggu penonton sambung...";
      break;
    }
    case "joined": {
      createPeer();
      micPromise = getMic(); // minta mikrofon sekarang, tapi jangan tunggu di sini
      statusEl.textContent = "Menyambung...";
      break;
    }
    case "viewer-joined": {
      createPeer();
      setupChannel(pc.createDataChannel("chat"));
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
        console.warn("Candidate gagal:", err);
      }
      break;
    }
    case "error": {
      alert(msg.message);
      break;
    }
    case "peer-left": {
      statusEl.textContent = "Pihak lain dah keluar";
      break;
    }
  }
};