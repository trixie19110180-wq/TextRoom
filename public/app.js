const socket = io();

const state = {
  username: "",
  room: "",
  typingTimer: null,
  people: [],
  toolsOpen: false
};

const stickers = [
  { id: "spark", label: "Spark" },
  { id: "wow", label: "Wow" },
  { id: "gg", label: "GG" },
  { id: "brb", label: "BRB" },
  { id: "fire", label: "Fire" },
  { id: "love", label: "Love" }
];

const emojis = ["😀", "😂", "😍", "😎", "😭", "😤", "😱", "🥳", "👍", "👎", "👏", "🙏", "🔥", "💯", "✨", "🎉", "❤️", "💀", "🤝", "👀", "🍿", "🚀", "✅", "⭐"];

const joinView = document.querySelector("#joinView");
const chatView = document.querySelector("#chatView");
const joinForm = document.querySelector("#joinForm");
const joinError = document.querySelector("#joinError");
const usernameInput = document.querySelector("#usernameInput");
const roomInput = document.querySelector("#roomInput");
const roomCode = document.querySelector("#roomCode");
const roomUser = document.querySelector("#roomUser");
const onlinePill = document.querySelector("#onlinePill");
const peopleList = document.querySelector("#peopleList");
const messages = document.querySelector("#messages");
const messageForm = document.querySelector("#messageForm");
const messageInput = document.querySelector("#messageInput");
const copyRoomButton = document.querySelector("#copyRoomButton");
const leaveButton = document.querySelector("#leaveButton");
const toolsButton = document.querySelector("#toolsButton");
const toolDrawer = document.querySelector("#toolDrawer");
const emojiGrid = document.querySelector("#emojiGrid");
const stickerGrid = document.querySelector("#stickerGrid");
const gifForm = document.querySelector("#gifForm");
const gifInput = document.querySelector("#gifInput");
const uploadForm = document.querySelector("#uploadForm");
const fileInput = document.querySelector("#fileInput");
const uploadStatus = document.querySelector("#uploadStatus");
const typingLine = document.querySelector("#typingLine");

init();

function init() {
  buildEmojiPicker();
  buildStickerPicker();
  bindEvents();
  createIcons();
}

function bindEvents() {
  roomInput.addEventListener("input", () => {
    roomInput.value = roomInput.value.replace(/\D/g, "").slice(0, 6);
  });

  joinForm.addEventListener("submit", (event) => {
    event.preventDefault();
    joinRoom();
  });

  messageForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendTextMessage();
  });

  messageInput.addEventListener("input", () => {
    autoResizeTextarea();
    socket.emit("typing:update", { isTyping: true });
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(() => {
      socket.emit("typing:update", { isTyping: false });
    }, 900);
  });

  messageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendTextMessage();
    }
  });

  copyRoomButton.addEventListener("click", async () => {
    await navigator.clipboard.writeText(state.room);
    copyRoomButton.classList.add("copied");
    setTimeout(() => copyRoomButton.classList.remove("copied"), 800);
  });

  leaveButton.addEventListener("click", () => {
    socket.emit("room:leave");
    resetToJoin();
  });

  toolsButton.addEventListener("click", () => {
    state.toolsOpen = !state.toolsOpen;
    toolDrawer.classList.toggle("hidden", !state.toolsOpen);
  });

  document.querySelectorAll(".drawer-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".drawer-tab").forEach((item) => item.classList.remove("active"));
      document.querySelectorAll(".drawer-panel").forEach((panel) => panel.classList.add("hidden"));
      tab.classList.add("active");
      document.querySelector(`#${tab.dataset.panel}`).classList.remove("hidden");
    });
  });

  gifForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendGif();
  });

  uploadForm.addEventListener("submit", (event) => {
    event.preventDefault();
    uploadFile();
  });

  socket.on("room:history", (items) => {
    messages.replaceChildren();
    items.forEach(renderMessage);
    scrollToLatest();
  });

  socket.on("room:state", ({ users, count }) => {
    state.people = users;
    onlinePill.textContent = `${count} online`;
    renderPeople();
  });

  socket.on("message:new", (message) => {
    renderMessage(message);
    scrollToLatest();
  });

  socket.on("typing:update", ({ username, isTyping }) => {
    typingLine.textContent = isTyping ? `${username} is typing...` : "";
  });

  socket.on("connect_error", () => {
    joinError.textContent = "Could not connect to the chat server.";
  });
}

function joinRoom() {
  const username = usernameInput.value.trim().replace(/\s+/g, " ");
  const room = roomInput.value.trim();

  joinError.textContent = "";

  if (!username || !/^[\p{L}\p{N}_ .-]{1,24}$/u.test(username)) {
    joinError.textContent = "Use 1-24 letters, numbers, spaces, dots, dashes, or underscores.";
    return;
  }

  if (!/^\d{6}$/.test(room)) {
    joinError.textContent = "Room code must be exactly 6 digits.";
    return;
  }

  socket.emit("room:join", { username, room }, (reply) => {
    if (!reply?.ok) {
      joinError.textContent = reply?.error || "Could not join the room.";
      return;
    }

    state.username = username;
    state.room = room;
    roomCode.textContent = room;
    roomUser.textContent = username;
    joinView.classList.add("hidden");
    chatView.classList.remove("hidden");
    messageInput.focus();
  });
}

function resetToJoin() {
  state.username = "";
  state.room = "";
  state.people = [];
  messages.replaceChildren();
  peopleList.replaceChildren();
  typingLine.textContent = "";
  chatView.classList.add("hidden");
  joinView.classList.remove("hidden");
  usernameInput.focus();
}

function sendTextMessage() {
  const text = messageInput.value.trim();
  if (!text) {
    return;
  }

  socket.emit("message:create", { type: "text", text }, (reply) => {
    if (!reply?.ok) {
      showUploadStatus(reply?.error || "Could not send message.", true);
      return;
    }

    messageInput.value = "";
    autoResizeTextarea();
    socket.emit("typing:update", { isTyping: false });
  });
}

function sendSticker(sticker) {
  socket.emit("message:create", { type: "sticker", sticker }, (reply) => {
    if (!reply?.ok) {
      showUploadStatus(reply?.error || "Could not send sticker.", true);
    }
  });
}

function sendGif() {
  const url = gifInput.value.trim();
  if (!url) {
    return;
  }

  socket.emit("message:create", { type: "gif", gif: { url, title: "GIF" } }, (reply) => {
    if (!reply?.ok) {
      showUploadStatus(reply?.error || "Could not send GIF.", true);
      return;
    }

    gifInput.value = "";
  });
}

async function uploadFile() {
  const file = fileInput.files?.[0];
  if (!file) {
    showUploadStatus("Choose a file first.", true);
    return;
  }

  const formData = new FormData();
  formData.append("file", file);
  showUploadStatus(`Uploading ${file.name}...`);

  try {
    const response = await fetch("/api/upload", {
      method: "POST",
      body: formData
    });
    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "Upload failed.");
    }

    socket.emit("message:create", { type: "file", file: result }, (reply) => {
      if (!reply?.ok) {
        showUploadStatus(reply?.error || "Could not send file.", true);
        return;
      }

      showUploadStatus(`Sent ${file.name}`);
      fileInput.value = "";
    });
  } catch (error) {
    showUploadStatus(error.message, true);
  }
}

function buildEmojiPicker() {
  emojis.forEach((emoji) => {
    const button = document.createElement("button");
    button.className = "emoji-button";
    button.type = "button";
    button.textContent = emoji;
    button.setAttribute("aria-label", `Insert ${emoji}`);
    button.addEventListener("click", () => {
      const nextValue = `${messageInput.value}${emoji}`;
      messageInput.value = nextValue.slice(0, 2000);
      messageInput.focus();
      autoResizeTextarea();
    });
    emojiGrid.append(button);
  });
}

function buildStickerPicker() {
  stickers.forEach((sticker) => {
    const button = document.createElement("button");
    const image = document.createElement("img");
    button.className = "sticker-button";
    button.type = "button";
    button.setAttribute("aria-label", `Send ${sticker.label} sticker`);
    image.src = `/stickers/${sticker.id}.svg`;
    image.alt = sticker.label;
    button.append(image);
    button.addEventListener("click", () => sendSticker(sticker));
    stickerGrid.append(button);
  });
}

function renderPeople() {
  peopleList.replaceChildren();
  state.people.forEach((person) => {
    const row = document.createElement("div");
    const avatar = document.createElement("div");
    const name = document.createElement("div");

    row.className = "person";
    avatar.className = "avatar";
    avatar.style.background = person.color;
    avatar.textContent = person.username.slice(0, 1).toUpperCase();
    name.className = "person-name";
    name.textContent = person.username;

    row.append(avatar, name);
    peopleList.append(row);
  });
}

function renderMessage(message) {
  if (message.type === "system") {
    const item = document.createElement("div");
    item.className = "message system";
    item.textContent = message.text;
    messages.append(item);
    return;
  }

  const item = document.createElement("article");
  const meta = document.createElement("div");
  const bubble = document.createElement("div");
  const name = document.createElement("span");
  const time = document.createElement("time");

  item.className = `message${message.username === state.username ? " own" : ""}`;
  meta.className = "message-meta";
  bubble.className = "message-bubble";
  name.textContent = message.username;
  name.style.color = message.userColor || "inherit";
  time.textContent = formatTime(message.createdAt);
  time.dateTime = message.createdAt;
  meta.append(name, time);

  if (message.type === "text") {
    bubble.textContent = message.text;
  }

  if (message.type === "sticker") {
    const image = document.createElement("img");
    image.className = "sticker-message";
    image.src = message.sticker.url;
    image.alt = `${message.sticker.label} sticker`;
    bubble.append(image);
  }

  if (message.type === "gif") {
    const wrapper = document.createElement("div");
    const image = document.createElement("img");
    wrapper.className = "message-media";
    image.src = message.gif.url;
    image.alt = message.gif.title || "GIF";
    image.loading = "lazy";
    wrapper.append(image);
    bubble.append(wrapper);
  }

  if (message.type === "file") {
    bubble.append(renderFile(message.file));
  }

  item.append(meta, bubble);
  messages.append(item);
}

function renderFile(file) {
  const wrapper = document.createElement("div");
  const link = document.createElement("a");

  wrapper.className = "message-media";
  link.className = "file-chip";
  link.href = file.url;
  link.download = file.name;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = `${file.name} (${formatBytes(file.size)})`;

  if (file.mediaType === "image") {
    const image = document.createElement("img");
    image.src = file.url;
    image.alt = file.name;
    image.loading = "lazy";
    wrapper.append(image, link);
    return wrapper;
  }

  if (file.mediaType === "video") {
    const video = document.createElement("video");
    video.src = file.url;
    video.controls = true;
    video.preload = "metadata";
    wrapper.append(video, link);
    return wrapper;
  }

  if (file.mediaType === "audio") {
    const audio = document.createElement("audio");
    audio.src = file.url;
    audio.controls = true;
    wrapper.append(audio, link);
    return wrapper;
  }

  wrapper.append(link);
  return wrapper;
}

function showUploadStatus(message, isError = false) {
  uploadStatus.textContent = message;
  uploadStatus.style.color = isError ? "#be123c" : "";
}

function autoResizeTextarea() {
  messageInput.style.height = "auto";
  messageInput.style.height = `${messageInput.scrollHeight}px`;
}

function scrollToLatest() {
  messages.scrollTop = messages.scrollHeight;
}

function formatTime(value) {
  return new Intl.DateTimeFormat([], {
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function formatBytes(bytes) {
  if (!bytes) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function createIcons() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}
