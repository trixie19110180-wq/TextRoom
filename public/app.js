const socket = io();

const state = {
  username: "",
  room: "",
  typingTimer: null,
  people: [],
  messagesById: new Map(),
  toolsOpen: false,
  replyTo: null,
  reactionTargetId: "",
  selectedPhoto: null,
  theme: "dark"
};

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const stickers = [
  { id: "spark", label: "Spark" },
  { id: "wow", label: "Wow" },
  { id: "gg", label: "GG" },
  { id: "brb", label: "BRB" },
  { id: "fire", label: "Fire" },
  { id: "love", label: "Love" }
];

const joinView = document.querySelector("#joinView");
const chatView = document.querySelector("#chatView");
const joinForm = document.querySelector("#joinForm");
const joinError = document.querySelector("#joinError");
const usernameInput = document.querySelector("#usernameInput");
const roomInput = document.querySelector("#roomInput");
const roomCode = document.querySelector("#roomCode");
const roomUser = document.querySelector("#roomUser");
const onlinePill = document.querySelector("#onlinePill");
const peopleButton = document.querySelector("#peopleButton");
const peopleCountLabel = document.querySelector("#peopleCountLabel");
const peopleList = document.querySelector("#peopleList");
const drawerPeopleList = document.querySelector("#drawerPeopleList");
const peopleDrawer = document.querySelector("#peopleDrawer");
const peopleBackdrop = document.querySelector("#peopleBackdrop");
const closePeopleButton = document.querySelector("#closePeopleButton");
const messages = document.querySelector("#messages");
const messageForm = document.querySelector("#messageForm");
const messageInput = document.querySelector("#messageInput");
const copyRoomButton = document.querySelector("#copyRoomButton");
const leaveButton = document.querySelector("#leaveButton");
const toolsButton = document.querySelector("#toolsButton");
const toolDrawer = document.querySelector("#toolDrawer");
const emojiPicker = document.querySelector("#emojiPicker");
const stickerGrid = document.querySelector("#stickerGrid");
const gifForm = document.querySelector("#gifForm");
const gifInput = document.querySelector("#gifInput");
const photoInput = document.querySelector("#photoInput");
const clearPhotoButton = document.querySelector("#clearPhotoButton");
const pollForm = document.querySelector("#pollForm");
const pollQuestionInput = document.querySelector("#pollQuestionInput");
const pollTargetInput = document.querySelector("#pollTargetInput");
const pollMultipleChoiceInput = document.querySelector("#pollMultipleChoiceInput");
const uploadForm = document.querySelector("#uploadForm");
const fileInput = document.querySelector("#fileInput");
const uploadStatus = document.querySelector("#uploadStatus");
const typingLine = document.querySelector("#typingLine");
const replyComposer = document.querySelector("#replyComposer");
const replyToName = document.querySelector("#replyToName");
const replyToSummary = document.querySelector("#replyToSummary");
const cancelReplyButton = document.querySelector("#cancelReplyButton");
const photoAttachment = document.querySelector("#photoAttachment");
const photoAttachmentPreview = document.querySelector("#photoAttachmentPreview");
const photoAttachmentName = document.querySelector("#photoAttachmentName");
const removeAttachedPhotoButton = document.querySelector("#removeAttachedPhotoButton");
const themeButtons = document.querySelectorAll(".theme-button");

init();

function init() {
  applySavedTheme();
  emojiPicker.dataSource = "/vendor/emoji-picker-data/en/emojibase/data.json";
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

  messages.addEventListener("click", handleMessageClick);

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
    state.reactionTargetId = "";
    toggleTools(!state.toolsOpen);
  });

  cancelReplyButton.addEventListener("click", clearReplyTarget);

  peopleButton.addEventListener("click", openPeopleDrawer);
  closePeopleButton.addEventListener("click", closePeopleDrawer);
  peopleBackdrop.addEventListener("click", closePeopleDrawer);

  themeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      setTheme(state.theme === "dark" ? "light" : "dark");
    });
  });

  document.querySelectorAll(".drawer-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activateDrawerPanel(tab.dataset.panel);
    });
  });

  emojiPicker.addEventListener("emoji-click", (event) => {
    const emoji = event.detail?.unicode;
    if (!emoji) {
      return;
    }

    if (state.reactionTargetId) {
      sendReaction(state.reactionTargetId, emoji);
      state.reactionTargetId = "";
      showStatus("");
      toggleTools(false);
      return;
    }

    insertIntoMessage(emoji);
  });

  gifForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendGif();
  });

  photoInput.addEventListener("change", () => {
    attachSelectedPhoto(photoInput.files?.[0]);
  });

  clearPhotoButton.addEventListener("click", clearSelectedPhoto);
  removeAttachedPhotoButton.addEventListener("click", clearSelectedPhoto);

  pollForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendPoll();
  });

  uploadForm.addEventListener("submit", (event) => {
    event.preventDefault();
    uploadSelectedFile(fileInput, "file");
  });

  socket.on("room:history", (items) => {
    state.messagesById.clear();
    messages.replaceChildren();
    items.forEach((message) => {
      state.messagesById.set(message.id, message);
      messages.append(buildMessageElement(message));
    });
    createIcons();
    scrollToLatest();
  });

  socket.on("room:state", ({ users, count }) => {
    state.people = users;
    onlinePill.textContent = `${count} online`;
    peopleCountLabel.textContent = String(count);
    renderPeople();
  });

  socket.on("message:new", (message) => {
    state.messagesById.set(message.id, message);
    messages.append(buildMessageElement(message));
    createIcons();
    scrollToLatest();
  });

  socket.on("message:updated", (message) => {
    state.messagesById.set(message.id, message);
    replaceRenderedMessage(message);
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
  state.messagesById.clear();
  state.replyTo = null;
  state.reactionTargetId = "";
  messages.replaceChildren();
  peopleList.replaceChildren();
  drawerPeopleList.replaceChildren();
  typingLine.textContent = "";
  closePeopleDrawer();
  clearReplyTarget();
  clearSelectedPhoto();
  chatView.classList.add("hidden");
  joinView.classList.remove("hidden");
  usernameInput.focus();
}

async function sendTextMessage() {
  const text = messageInput.value.trim();
  const selectedPhoto = state.selectedPhoto;

  if (!text && !selectedPhoto) {
    return;
  }

  if (selectedPhoto) {
    try {
      const file = await uploadFileWithProgress(selectedPhoto.file);
      file.caption = text;
      socket.emit("message:create", { type: "file", file, replyToId: state.replyTo?.id }, (reply) => {
        if (!reply?.ok) {
          showStatus(reply?.error || "Could not send photo.", true);
          return;
        }

        messageInput.value = "";
        autoResizeTextarea();
        clearSelectedPhoto();
        clearReplyTarget();
        socket.emit("typing:update", { isTyping: false });
      });
    } catch (error) {
      showStatus(error.message, true);
    }
    return;
  }

  socket.emit("message:create", { type: "text", text, replyToId: state.replyTo?.id }, (reply) => {
    if (!reply?.ok) {
      showStatus(reply?.error || "Could not send message.", true);
      return;
    }

    messageInput.value = "";
    autoResizeTextarea();
    clearReplyTarget();
    socket.emit("typing:update", { isTyping: false });
  });
}

function sendPoll() {
  const question = pollQuestionInput.value.trim();
  const options = Array.from(document.querySelectorAll(".poll-option-input"))
    .map((input) => input.value.trim())
    .filter(Boolean);
  const targetVotes = Number.parseInt(pollTargetInput.value, 10);
  const multiple = pollMultipleChoiceInput.checked;

  socket.emit("message:create", {
    type: "poll",
    poll: { question, options, targetVotes, multiple },
    replyToId: state.replyTo?.id
  }, (reply) => {
    if (!reply?.ok) {
      showStatus(reply?.error || "Could not create poll.", true);
      return;
    }

    pollForm.reset();
    pollTargetInput.value = "5";
    clearReplyTarget();
    toggleTools(false);
  });
}

function sendSticker(sticker) {
  socket.emit("message:create", { type: "sticker", sticker, replyToId: state.replyTo?.id }, (reply) => {
    if (!reply?.ok) {
      showStatus(reply?.error || "Could not send sticker.", true);
      return;
    }
    clearReplyTarget();
  });
}

function sendGif() {
  const url = gifInput.value.trim();
  if (!url) {
    return;
  }

  socket.emit("message:create", { type: "gif", gif: { url, title: "GIF" }, replyToId: state.replyTo?.id }, (reply) => {
    if (!reply?.ok) {
      showStatus(reply?.error || "Could not send GIF.", true);
      return;
    }

    gifInput.value = "";
    clearReplyTarget();
  });
}

async function uploadSelectedFile(input, kind) {
  const file = input.files?.[0];
  if (!file) {
    showStatus(kind === "photo" ? "Choose a photo first." : "Choose a file first.", true);
    return;
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    showStatus(`Uploads are limited to ${formatBytes(MAX_UPLOAD_BYTES)}.`, true);
    return;
  }

  try {
    const result = await uploadFileWithProgress(file);
    socket.emit("message:create", { type: "file", file: result, replyToId: state.replyTo?.id }, (reply) => {
      if (!reply?.ok) {
        showStatus(reply?.error || "Could not send upload.", true);
        return;
      }

      showStatus(`Sent ${file.name}`);
      input.value = "";
      clearReplyTarget();
    });
  } catch (error) {
    showStatus(error.message, true);
  }
}

function attachSelectedPhoto(file) {
  if (!file) {
    clearSelectedPhoto();
    return;
  }

  if (!file.type.startsWith("image/")) {
    showStatus("Choose an image file.", true);
    clearSelectedPhoto();
    return;
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    showStatus(`Uploads are limited to ${formatBytes(MAX_UPLOAD_BYTES)}.`, true);
    clearSelectedPhoto();
    return;
  }

  clearSelectedPhoto(false);
  const previewUrl = URL.createObjectURL(file);
  state.selectedPhoto = { file, previewUrl };
  photoAttachmentPreview.src = previewUrl;
  photoAttachmentName.textContent = file.name;
  photoAttachment.classList.remove("hidden");
  showStatus("Photo attached. Press send when ready.");
  toggleTools(false);
  messageInput.focus();
}

function clearSelectedPhoto(resetInput = true) {
  if (state.selectedPhoto?.previewUrl) {
    URL.revokeObjectURL(state.selectedPhoto.previewUrl);
  }
  state.selectedPhoto = null;
  photoAttachmentPreview.removeAttribute("src");
  photoAttachmentName.textContent = "";
  photoAttachment.classList.add("hidden");
  if (resetInput) {
    photoInput.value = "";
  }
}

function uploadFileWithProgress(file) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file);

    xhr.open("POST", "/api/upload");
    xhr.responseType = "json";

    xhr.upload.addEventListener("progress", (event) => {
      if (!event.lengthComputable) {
        showStatus(`Uploading ${file.name}...`);
        return;
      }
      const percent = Math.round((event.loaded / event.total) * 100);
      showStatus(`Uploading ${file.name}: ${percent}%`);
    });

    xhr.addEventListener("load", () => {
      const result = xhr.response || {};
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(result.error || "Upload failed."));
        return;
      }
      resolve(result);
    });

    xhr.addEventListener("error", () => reject(new Error("Upload failed. Check your connection and try again.")));
    xhr.addEventListener("abort", () => reject(new Error("Upload was canceled.")));
    xhr.send(formData);
  });
}

function sendReaction(messageId, emoji) {
  socket.emit("message:react", { messageId, emoji }, (reply) => {
    if (!reply?.ok) {
      showStatus(reply?.error || "Could not react.", true);
    }
  });
}

function sendEdit(message) {
  if (!message || message.type !== "text" || message.deleted) {
    return;
  }

  const nextText = window.prompt("Edit message", message.text || "");
  if (nextText === null) {
    return;
  }

  socket.emit("message:edit", { messageId: message.id, text: nextText }, (reply) => {
    if (!reply?.ok) {
      showStatus(reply?.error || "Could not edit message.", true);
    }
  });
}

function sendDelete(messageId) {
  if (!window.confirm("Delete this message?")) {
    return;
  }

  socket.emit("message:delete", { messageId }, (reply) => {
    if (!reply?.ok) {
      showStatus(reply?.error || "Could not delete message.", true);
    }
  });
}

function handleMessageClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }

  const item = button.closest("[data-message-id]");
  const messageId = item?.dataset.messageId;
  const message = state.messagesById.get(messageId);
  if (!message) {
    return;
  }

  const action = button.dataset.action;

  if (action === "reply") {
    setReplyTarget(message);
  }

  if (action === "react") {
    state.reactionTargetId = message.id;
    toggleTools(true);
    activateDrawerPanel("emojiPanel");
    showStatus("Choose an emoji to react.");
  }

  if (action === "quick-react") {
    sendReaction(message.id, button.dataset.emoji);
  }

  if (action === "edit") {
    sendEdit(message);
  }

  if (action === "delete") {
    sendDelete(message.id);
  }

  if (action === "poll-vote") {
    sendPollVote(message.id, button.dataset.optionId);
  }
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
  const lists = [peopleList, drawerPeopleList];
  lists.forEach((list) => list.replaceChildren());

  state.people.forEach((person) => {
    lists.forEach((list) => list.append(buildPersonElement(person)));
  });
}

function buildPersonElement(person) {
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
  return row;
}

function buildMessageElement(message) {
  if (message.type === "system") {
    const item = document.createElement("div");
    item.className = "message system";
    item.dataset.messageId = message.id;
    item.textContent = message.text;
    return item;
  }

  const item = document.createElement("article");
  const meta = document.createElement("div");
  const bubble = document.createElement("div");
  const name = document.createElement("span");
  const time = document.createElement("time");

  item.className = `message${isOwnMessage(message) ? " own" : ""}${message.deleted ? " deleted" : ""}`;
  item.dataset.messageId = message.id;
  meta.className = "message-meta";
  bubble.className = "message-bubble";

  name.textContent = message.username;
  name.className = "sender-name";
  name.style.color = message.userColor || "inherit";
  time.textContent = formatTime(message.createdAt);
  time.dateTime = message.createdAt;
  meta.append(name, time);

  if (message.editedAt && !message.deleted) {
    const edited = document.createElement("span");
    edited.textContent = "edited";
    meta.append(edited);
  }

  if (message.deleted) {
    bubble.classList.add("deleted-bubble");
    bubble.textContent = "Message deleted";
    item.append(meta, bubble);
    return item;
  }

  if (message.replyTo) {
    bubble.append(buildReplyPreview(message.replyTo));
  }

  bubble.append(buildMessageContent(message));
  item.append(meta, bubble, buildReactions(message), buildMessageActions(message));
  return item;
}

function buildReplyPreview(replyTo) {
  const preview = document.createElement("div");
  const name = document.createElement("span");
  const summary = document.createElement("p");

  preview.className = "reply-preview";
  name.textContent = replyTo.username;
  summary.textContent = replyTo.summary;
  preview.append(name, summary);
  return preview;
}

function buildMessageContent(message) {
  if (message.type === "text") {
    return renderFormattedText(message.text);
  }

  if (message.type === "sticker") {
    const image = document.createElement("img");
    image.className = "sticker-message";
    image.src = message.sticker.url;
    image.alt = `${message.sticker.label} sticker`;
    return image;
  }

  if (message.type === "gif") {
    const wrapper = document.createElement("div");
    const image = document.createElement("img");
    wrapper.className = "message-media";
    image.src = message.gif.url;
    image.alt = message.gif.title || "GIF";
    image.loading = "lazy";
    wrapper.append(image);
    return wrapper;
  }

  if (message.type === "file") {
    return renderFile(message.file);
  }

  if (message.type === "poll") {
    return renderPoll(message);
  }

  return document.createTextNode("");
}

function sendPollVote(messageId, optionId) {
  socket.emit("poll:vote", { messageId, optionId }, (reply) => {
    if (!reply?.ok) {
      showStatus(reply?.error || "Could not vote.", true);
    }
  });
}

function buildMessageActions(message) {
  const actions = document.createElement("div");
  actions.className = "message-actions";
  actions.append(
    actionButton("reply", "Reply", "reply"),
    actionButton("react", "React", "smile-plus")
  );

  if (isOwnMessage(message) && message.type === "text") {
    actions.append(actionButton("edit", "Edit", "pencil"));
  }

  if (isOwnMessage(message)) {
    actions.append(actionButton("delete", "Delete", "trash-2", "danger"));
  }

  return actions;
}

function actionButton(action, label, icon, extraClass = "") {
  const button = document.createElement("button");
  button.className = `mini-action ${extraClass}`.trim();
  button.type = "button";
  button.dataset.action = action;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = `<i data-lucide="${icon}" aria-hidden="true"></i>`;
  return button;
}

function buildReactions(message) {
  const reactions = document.createElement("div");
  reactions.className = "reaction-row";

  Object.entries(message.reactions || {}).forEach(([emoji, users]) => {
    const button = document.createElement("button");
    button.className = users.includes(state.username) ? "reaction-chip active" : "reaction-chip";
    button.type = "button";
    button.dataset.action = "quick-react";
    button.dataset.emoji = emoji;
    button.title = users.join(", ");
    button.textContent = `${emoji} ${users.length}`;
    reactions.append(button);
  });

  return reactions;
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

  if (file.caption) {
    wrapper.append(renderFormattedText(file.caption));
  }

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

function renderPoll(message) {
  const poll = message.poll;
  const wrapper = document.createElement("div");
  const question = document.createElement("div");
  const mode = document.createElement("div");
  const totalVotes = poll.totalVotes || 0;
  const targetVotes = poll.targetVotes || 1;
  const optionCounts = countPollOptions(poll);
  const currentVotes = getCurrentUserPollVotes(poll);

  wrapper.className = "poll-card";
  question.className = "poll-question";
  question.append(renderFormattedText(poll.question));
  mode.className = "poll-mode";
  mode.textContent = `${poll.multiple ? "Multiple choice" : "Single choice"} · ${totalVotes}/${targetVotes} voters${poll.closed ? " · ended" : ""}`;
  wrapper.append(question, mode);

  poll.options.forEach((option) => {
    const count = optionCounts.get(option.id) || 0;
    const percent = totalVotes ? Math.round((count / totalVotes) * 100) : 0;
    const optionButton = document.createElement("button");
    const fill = document.createElement("span");
    const label = document.createElement("span");
    const result = document.createElement("span");

    optionButton.className = currentVotes.includes(option.id) ? "poll-option selected" : "poll-option";
    optionButton.type = "button";
    optionButton.dataset.action = "poll-vote";
    optionButton.dataset.optionId = option.id;
    optionButton.disabled = Boolean(poll.closed);
    fill.className = "poll-fill";
    fill.style.width = `${percent}%`;
    label.className = "poll-label";
    label.textContent = option.label;
    result.className = "poll-result";
    result.textContent = `${count} · ${percent}%`;
    optionButton.append(fill, label, result);
    wrapper.append(optionButton);
  });

  return wrapper;
}

function countPollOptions(poll) {
  const counts = new Map();
  Object.values(poll.votes || {}).forEach((optionIds) => {
    (Array.isArray(optionIds) ? optionIds : [optionIds]).forEach((optionId) => {
      counts.set(optionId, (counts.get(optionId) || 0) + 1);
    });
  });
  return counts;
}

function getCurrentUserPollVotes(poll) {
  const votes = poll.votes?.[socket.id] || [];
  return Array.isArray(votes) ? votes : [votes];
}

function isOwnMessage(message) {
  if (message.userId) {
    return message.userId === socket.id;
  }
  return message.username === state.username;
}

function replaceRenderedMessage(message) {
  const current = messages.querySelector(`[data-message-id="${message.id}"]`);
  if (!current) {
    messages.append(buildMessageElement(message));
  } else {
    current.replaceWith(buildMessageElement(message));
  }
  createIcons();
}

function setReplyTarget(message) {
  if (!message || message.deleted || message.type === "system") {
    return;
  }

  state.replyTo = {
    id: message.id,
    username: message.username,
    summary: summarizeMessage(message)
  };
  replyToName.textContent = `Replying to ${message.username}`;
  replyToSummary.textContent = state.replyTo.summary;
  replyComposer.classList.remove("hidden");
  messageInput.focus();
}

function clearReplyTarget() {
  state.replyTo = null;
  replyToName.textContent = "";
  replyToSummary.textContent = "";
  replyComposer.classList.add("hidden");
}

function summarizeMessage(message) {
  if (message.type === "text") {
    return message.text || "Message";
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

function renderFormattedText(text) {
  const container = document.createElement("div");
  container.className = "formatted-text";
  appendFormattedText(container, String(text || ""));
  return container;
}

function appendFormattedText(parent, text) {
  const pattern = /(\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|~~[^~\n]+~~)/g;
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.append(document.createTextNode(text.slice(lastIndex, match.index)));
    }

    const token = match[0];
    let element;
    let content;

    if (token.startsWith("**") || token.startsWith("__")) {
      element = document.createElement("strong");
      content = token.slice(2, -2);
    } else if (token.startsWith("*") || token.startsWith("_")) {
      element = document.createElement("em");
      content = token.slice(1, -1);
    } else if (token.startsWith("`")) {
      element = document.createElement("code");
      content = token.slice(1, -1);
    } else {
      element = document.createElement("s");
      content = token.slice(2, -2);
    }

    element.textContent = content;
    parent.append(element);
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    parent.append(document.createTextNode(text.slice(lastIndex)));
  }
}

function insertIntoMessage(text) {
  const start = messageInput.selectionStart ?? messageInput.value.length;
  const end = messageInput.selectionEnd ?? messageInput.value.length;
  const next = `${messageInput.value.slice(0, start)}${text}${messageInput.value.slice(end)}`.slice(0, 2000);
  messageInput.value = next;
  messageInput.selectionStart = start + text.length;
  messageInput.selectionEnd = start + text.length;
  messageInput.focus();
  autoResizeTextarea();
}

function toggleTools(isOpen) {
  state.toolsOpen = isOpen;
  toolDrawer.classList.toggle("hidden", !isOpen);
}

function activateDrawerPanel(panelId) {
  document.querySelectorAll(".drawer-tab").forEach((item) => {
    item.classList.toggle("active", item.dataset.panel === panelId);
  });
  document.querySelectorAll(".drawer-panel").forEach((panel) => {
    panel.classList.toggle("hidden", panel.id !== panelId);
  });
}

function openPeopleDrawer() {
  peopleDrawer.classList.remove("hidden");
  peopleBackdrop.classList.remove("hidden");
}

function closePeopleDrawer() {
  peopleDrawer.classList.add("hidden");
  peopleBackdrop.classList.add("hidden");
}

function applySavedTheme() {
  const saved = localStorage.getItem("textroom-theme");
  setTheme(saved === "light" ? "light" : "dark");
}

function setTheme(theme) {
  state.theme = theme;
  document.body.dataset.theme = theme;
  document.querySelector("meta[name='theme-color']").setAttribute("content", theme === "dark" ? "#050505" : "#ffffff");
  localStorage.setItem("textroom-theme", theme);
}

function showStatus(message, isError = false) {
  uploadStatus.textContent = message;
  uploadStatus.style.color = isError ? "var(--danger)" : "";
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
