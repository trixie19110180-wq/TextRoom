const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const express = require("express");
const multer = require("multer");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 1e6
});

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const UPLOAD_DIR = path.join(__dirname, "uploads");
const EMOJI_PICKER_DIR = path.join(__dirname, "node_modules", "emoji-picker-element");
const EMOJI_DATA_DIR = path.join(__dirname, "node_modules", "emoji-picker-element-data");
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 50 * 1024 * 1024);
const MAX_HISTORY = 100;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_REACTION_LENGTH = 24;
const MAX_POLL_OPTIONS = 8;
const MAX_POLL_OPTION_LENGTH = 80;
const MAX_POLL_QUESTION_LENGTH = 180;
const ROOM_PATTERN = /^\d{6}$/;
const USERNAME_PATTERN = /^[\p{L}\p{N}_ .-]{1,24}$/u;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const rooms = new Map();
const history = new Map();

const storage = multer.diskStorage({
  destination: (_req, _file, done) => done(null, UPLOAD_DIR),
  filename: (_req, file, done) => {
    const extension = path.extname(file.originalname || "").slice(0, 24);
    done(null, `${Date.now()}-${crypto.randomUUID()}${extension}`);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_UPLOAD_BYTES
  }
});

app.use(express.json());
app.use(express.static(PUBLIC_DIR));
app.use("/vendor/emoji-picker-element", express.static(EMOJI_PICKER_DIR));
app.use("/vendor/emoji-picker-data", express.static(EMOJI_DATA_DIR));
app.use("/uploads", express.static(UPLOAD_DIR, {
  fallthrough: false,
  immutable: true,
  maxAge: "1d"
}));

app.get("/healthz", (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/upload", upload.single("file"), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "No file was uploaded." });
    return;
  }

  res.json({
    id: crypto.randomUUID(),
    url: `/uploads/${req.file.filename}`,
    name: req.file.originalname,
    size: req.file.size,
    mime: req.file.mimetype || "application/octet-stream",
    mediaType: getMediaType(req.file.mimetype || "")
  });
});

app.use((error, _req, res, next) => {
  if (!error) {
    next();
    return;
  }

  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    res.status(413).json({ error: `Uploads are limited to ${formatBytes(MAX_UPLOAD_BYTES)}.` });
    return;
  }

  console.error(error);
  res.status(500).json({ error: "Something went wrong." });
});

io.on("connection", (socket) => {
  socket.on("room:join", ({ username, room }, reply) => {
    const cleanUsername = normalizeUsername(username);
    const cleanRoom = String(room || "").trim();

    if (!cleanUsername) {
      sendReply(reply, { ok: false, error: "Use 1-24 letters, numbers, spaces, dots, dashes, or underscores." });
      return;
    }

    if (!ROOM_PATTERN.test(cleanRoom)) {
      sendReply(reply, { ok: false, error: "Room code must be exactly 6 digits." });
      return;
    }

    leaveCurrentRoom(socket);
    socket.data.username = cleanUsername;
    socket.data.room = cleanRoom;
    socket.data.color = colorForName(cleanUsername);
    socket.join(cleanRoom);

    getRoomUsers(cleanRoom).set(socket.id, {
      id: socket.id,
      username: cleanUsername,
      color: socket.data.color
    });

    const systemMessage = createMessage({
      type: "system",
      room: cleanRoom,
      text: `${cleanUsername} joined the room.`
    });

    addToHistory(cleanRoom, systemMessage);
    socket.emit("room:history", getHistory(cleanRoom));
    io.to(cleanRoom).emit("message:new", systemMessage);
    emitRoomState(cleanRoom);

    sendReply(reply, { ok: true, room: cleanRoom, username: cleanUsername });
  });

  socket.on("message:create", (payload, reply) => {
    const room = socket.data.room;
    const username = socket.data.username;

    if (!room || !username) {
      sendReply(reply, { ok: false, error: "Join a room before sending messages." });
      return;
    }

    const parsed = parseMessagePayload(payload, room);
    if (!parsed.ok) {
      sendReply(reply, parsed);
      return;
    }

    const message = createMessage({
      ...parsed.message,
      room,
      userId: socket.id,
      username,
      userColor: socket.data.color,
      reactions: {}
    });

    addToHistory(room, message);
    io.to(room).emit("message:new", message);
    sendReply(reply, { ok: true });
  });

  socket.on("message:edit", ({ messageId, text }, reply) => {
    const room = socket.data.room;
    const username = socket.data.username;
    const message = findMessage(room, messageId);
    const cleanText = normalizeText(text);

    if (!room || !username) {
      sendReply(reply, { ok: false, error: "Join a room before editing messages." });
      return;
    }

    if (!message || message.type === "system" || message.deleted) {
      sendReply(reply, { ok: false, error: "Message is not available." });
      return;
    }

    if (!ownsMessage(socket, message)) {
      sendReply(reply, { ok: false, error: "You can only edit your own messages." });
      return;
    }

    if (message.type !== "text") {
      sendReply(reply, { ok: false, error: "Only text messages can be edited." });
      return;
    }

    if (!cleanText) {
      sendReply(reply, { ok: false, error: "Edited message cannot be empty." });
      return;
    }

    message.text = cleanText;
    message.editedAt = new Date().toISOString();
    message.updatedAt = message.editedAt;
    io.to(room).emit("message:updated", message);
    sendReply(reply, { ok: true });
  });

  socket.on("message:delete", ({ messageId }, reply) => {
    const room = socket.data.room;
    const username = socket.data.username;
    const message = findMessage(room, messageId);

    if (!room || !username) {
      sendReply(reply, { ok: false, error: "Join a room before deleting messages." });
      return;
    }

    if (!message || message.type === "system" || message.deleted) {
      sendReply(reply, { ok: false, error: "Message is not available." });
      return;
    }

    if (!ownsMessage(socket, message)) {
      sendReply(reply, { ok: false, error: "You can only delete your own messages." });
      return;
    }

    message.deleted = true;
    message.deletedAt = new Date().toISOString();
    message.updatedAt = message.deletedAt;
    message.text = "";
    message.file = null;
    message.gif = null;
    message.sticker = null;
    message.poll = null;
    message.reactions = {};
    io.to(room).emit("message:updated", message);
    sendReply(reply, { ok: true });
  });

  socket.on("message:react", ({ messageId, emoji }, reply) => {
    const room = socket.data.room;
    const username = socket.data.username;
    const message = findMessage(room, messageId);
    const cleanEmoji = normalizeReactionEmoji(emoji);

    if (!room || !username) {
      sendReply(reply, { ok: false, error: "Join a room before reacting." });
      return;
    }

    if (!message || message.type === "system" || message.deleted) {
      sendReply(reply, { ok: false, error: "Message is not available." });
      return;
    }

    if (!cleanEmoji) {
      sendReply(reply, { ok: false, error: "Choose an emoji reaction." });
      return;
    }

    const reactions = message.reactions || {};
    const usernames = new Set(reactions[cleanEmoji] || []);
    if (usernames.has(username)) {
      usernames.delete(username);
    } else {
      usernames.add(username);
    }

    if (usernames.size === 0) {
      delete reactions[cleanEmoji];
    } else {
      reactions[cleanEmoji] = Array.from(usernames).sort((a, b) => a.localeCompare(b));
    }

    message.reactions = reactions;
    message.updatedAt = new Date().toISOString();
    io.to(room).emit("message:updated", message);
    sendReply(reply, { ok: true, reactions: message.reactions });
  });

  socket.on("poll:vote", ({ messageId, optionId }, reply) => {
    const room = socket.data.room;
    const username = socket.data.username;
    const voterId = socket.id;
    const message = findMessage(room, messageId);
    const cleanOptionId = String(optionId || "").trim();

    if (!room || !username) {
      sendReply(reply, { ok: false, error: "Join a room before voting." });
      return;
    }

    if (!message || message.type !== "poll" || message.deleted) {
      sendReply(reply, { ok: false, error: "Poll is not available." });
      return;
    }

    if (message.poll.closed) {
      sendReply(reply, { ok: false, error: "This poll has ended." });
      return;
    }

    if (!message.poll.options.some((option) => option.id === cleanOptionId)) {
      sendReply(reply, { ok: false, error: "Choose a poll option." });
      return;
    }

    const votes = message.poll.votes || {};
    const previousVotes = Array.isArray(votes[voterId]) ? votes[voterId] : [];

    if (message.poll.multiple) {
      if (previousVotes.includes(cleanOptionId)) {
        const nextVotes = previousVotes.filter((id) => id !== cleanOptionId);
        if (nextVotes.length) {
          votes[voterId] = nextVotes;
        } else {
          delete votes[voterId];
        }
      } else {
        votes[voterId] = [...previousVotes, cleanOptionId];
      }
    } else {
      votes[voterId] = [cleanOptionId];
    }

    message.poll.votes = votes;
    message.poll.totalVotes = Object.keys(votes).length;

    if (message.poll.totalVotes >= message.poll.targetVotes) {
      message.poll.closed = true;
      message.poll.closedAt = new Date().toISOString();
    }

    message.updatedAt = new Date().toISOString();
    io.to(room).emit("message:updated", message);
    sendReply(reply, { ok: true });
  });

  socket.on("typing:update", ({ isTyping }) => {
    const room = socket.data.room;
    const username = socket.data.username;

    if (!room || !username) {
      return;
    }

    socket.to(room).emit("typing:update", {
      username,
      isTyping: Boolean(isTyping)
    });
  });

  socket.on("room:leave", () => {
    leaveCurrentRoom(socket);
  });

  socket.on("disconnect", () => {
    leaveCurrentRoom(socket);
  });
});

server.listen(PORT, () => {
  console.log(`Chat server listening on http://localhost:${PORT}`);
});

function normalizeUsername(value) {
  const username = String(value || "").replace(/\s+/g, " ").trim();
  if (!USERNAME_PATTERN.test(username)) {
    return "";
  }
  return username;
}

function getRoomUsers(room) {
  if (!rooms.has(room)) {
    rooms.set(room, new Map());
  }
  return rooms.get(room);
}

function getHistory(room) {
  return history.get(room) || [];
}

function findMessage(room, messageId) {
  const cleanId = normalizeMessageId(messageId);
  if (!room || !cleanId) {
    return null;
  }
  return getHistory(room).find((message) => message.id === cleanId) || null;
}

function ownsMessage(socket, message) {
  if (!message) {
    return false;
  }

  if (message.userId) {
    return message.userId === socket.id;
  }

  return message.username === socket.data.username;
}

function addToHistory(room, message) {
  const items = getHistory(room);
  items.push(message);
  if (items.length > MAX_HISTORY) {
    items.splice(0, items.length - MAX_HISTORY);
  }
  history.set(room, items);
}

function emitRoomState(room) {
  const users = Array.from(getRoomUsers(room).values());
  io.to(room).emit("room:state", {
    room,
    users,
    count: users.length
  });
}

function leaveCurrentRoom(socket) {
  const room = socket.data.room;
  const username = socket.data.username;

  if (!room) {
    return;
  }

  socket.leave(room);
  const users = getRoomUsers(room);
  users.delete(socket.id);

  if (username) {
    const systemMessage = createMessage({
      type: "system",
      room,
      text: `${username} left the room.`
    });
    addToHistory(room, systemMessage);
    socket.to(room).emit("message:new", systemMessage);
  }

  emitRoomState(room);

  if (users.size === 0) {
    rooms.delete(room);
  }

  socket.data.room = null;
}

function parseMessagePayload(payload = {}, room) {
  const type = String(payload.type || "text");
  const replyTo = normalizeReplyTarget(room, payload.replyToId);

  if (payload.replyToId && !replyTo) {
    return { ok: false, error: "That message is no longer available to reply to." };
  }

  if (type === "text") {
    const text = normalizeText(payload.text);
    if (!text) {
      return { ok: false, error: "Write a message first." };
    }
    return { ok: true, message: withoutEmptyReply({ type, text, replyTo }) };
  }

  if (type === "sticker") {
    const sticker = normalizeSticker(payload.sticker);
    if (!sticker) {
      return { ok: false, error: "Choose a sticker first." };
    }
    return { ok: true, message: withoutEmptyReply({ type, sticker, replyTo }) };
  }

  if (type === "gif") {
    const gif = normalizeGif(payload.gif);
    if (!gif) {
      return { ok: false, error: "Use a valid http or https GIF URL." };
    }
    return { ok: true, message: withoutEmptyReply({ type, gif, replyTo }) };
  }

  if (type === "file") {
    const file = normalizeFile(payload.file);
    if (!file) {
      return { ok: false, error: "Upload a file first." };
    }
    return { ok: true, message: withoutEmptyReply({ type, file, replyTo }) };
  }

  if (type === "poll") {
    const poll = normalizePoll(payload.poll);
    if (!poll) {
      return { ok: false, error: "Poll needs a question, at least 2 options, and a vote limit." };
    }
    return { ok: true, message: withoutEmptyReply({ type, poll, replyTo }) };
  }

  return { ok: false, error: "Unsupported message type." };
}

function normalizeText(value) {
  return String(value || "").replace(/\r/g, "").trim().slice(0, MAX_MESSAGE_LENGTH);
}

function normalizeMessageId(value) {
  const id = String(value || "").trim();
  if (!id || id.length > 100) {
    return "";
  }
  return id;
}

function normalizeReplyTarget(room, messageId) {
  const message = findMessage(room, messageId);
  if (!message || message.type === "system") {
    return null;
  }

  return {
    id: message.id,
    username: message.username || "Someone",
    type: message.type,
    summary: summarizeMessage(message)
  };
}

function summarizeMessage(message) {
  if (message.deleted) {
    return "Deleted message";
  }

  if (message.type === "text") {
    return String(message.text || "").slice(0, 120);
  }

  if (message.type === "sticker") {
    return `${message.sticker?.label || "Sticker"} sticker`;
  }

  if (message.type === "gif") {
    return message.gif?.title || "GIF";
  }

  if (message.type === "file") {
    return message.file?.caption || message.file?.name || "File";
  }

  if (message.type === "poll") {
    return `Poll: ${message.poll?.question || "Question"}`;
  }

  return "Message";
}

function withoutEmptyReply(message) {
  if (!message.replyTo) {
    delete message.replyTo;
  }
  return message;
}

function normalizeReactionEmoji(value) {
  const emoji = String(value || "").trim();
  if (!emoji || emoji.length > MAX_REACTION_LENGTH || /[\r\n\t]/.test(emoji)) {
    return "";
  }

  if (!/[\p{Emoji}\p{Extended_Pictographic}]/u.test(emoji)) {
    return "";
  }

  return emoji;
}

function normalizeSticker(value = {}) {
  const allowed = new Set(["spark", "wow", "gg", "brb", "fire", "love"]);
  const id = String(value.id || "").trim();
  if (!allowed.has(id)) {
    return null;
  }

  return {
    id,
    label: String(value.label || id).trim().slice(0, 24),
    url: `/stickers/${id}.svg`
  };
}

function normalizeGif(value = {}) {
  const url = String(value.url || "").trim();
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return null;
    }
    return {
      url: parsed.toString(),
      title: String(value.title || "GIF").trim().slice(0, 80)
    };
  } catch {
    return null;
  }
}

function normalizeFile(value = {}) {
  const url = String(value.url || "").trim();
  const name = String(value.name || "file").trim().slice(0, 160);
  const mime = String(value.mime || "application/octet-stream").trim().slice(0, 100);
  const mediaType = getMediaType(mime);
  const size = Number(value.size || 0);
  const caption = normalizeText(value.caption || "");

  if (!url.startsWith("/uploads/") || !name) {
    return null;
  }

  const file = {
    url,
    name,
    mime,
    mediaType,
    size: Number.isFinite(size) ? size : 0
  };

  if (caption) {
    file.caption = caption;
  }

  return file;
}

function normalizePoll(value = {}) {
  const question = String(value.question || "").replace(/\s+/g, " ").trim().slice(0, MAX_POLL_QUESTION_LENGTH);
  const rawOptions = Array.isArray(value.options) ? value.options : [];
  const options = [];
  const seen = new Set();

  for (const option of rawOptions) {
    const label = String(option || "").replace(/\s+/g, " ").trim().slice(0, MAX_POLL_OPTION_LENGTH);
    const key = label.toLocaleLowerCase();
    if (!label || seen.has(key)) {
      continue;
    }
    seen.add(key);
    options.push({
      id: crypto.randomUUID(),
      label
    });
    if (options.length === MAX_POLL_OPTIONS) {
      break;
    }
  }

  const targetVotes = Math.max(1, Math.min(999, Number.parseInt(value.targetVotes, 10) || 0));

  if (!question || options.length < 2 || !targetVotes) {
    return null;
  }

  return {
    question,
    options,
    multiple: Boolean(value.multiple),
    targetVotes,
    totalVotes: 0,
    votes: {},
    closed: false
  };
}

function createMessage(message) {
  return {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ...message
  };
}

function colorForName(name) {
  const palette = ["#0f766e", "#7c3aed", "#c2410c", "#0369a1", "#be123c", "#4d7c0f", "#9333ea", "#b45309"];
  const hash = crypto.createHash("sha256").update(name).digest();
  return palette[hash[0] % palette.length];
}

function getMediaType(mime) {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
}

function sendReply(reply, payload) {
  if (typeof reply === "function") {
    reply(payload);
  }
}

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}
