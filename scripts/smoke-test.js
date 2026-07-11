const { io } = require("socket.io-client");

const url = process.env.SMOKE_URL || `http://localhost:${process.env.PORT || 4173}`;
const room = "123456";
const messageText = `smoke ${Date.now()}`;
const replyText = `reply ${Date.now()}`;
const editedText = `edited ${Date.now()}`;

async function main() {
  const alice = createClient("Alice");
  const bob = createClient("Bob");

  try {
    await Promise.all([waitForConnect(alice), waitForConnect(bob)]);
    await emitWithAck(alice, "room:join", { username: "Alice", room });
    await emitWithAck(bob, "room:join", { username: "Bob", room });

    const receivedByBob = waitForEvent(bob, "message:new", (message) => {
      return message.type === "text" && message.username === "Alice" && message.text === messageText;
    });

    await emitWithAck(alice, "message:create", { type: "text", text: messageText });
    const aliceMessage = await receivedByBob;

    const replyReceivedByAlice = waitForEvent(alice, "message:new", (message) => {
      return message.type === "text" &&
        message.username === "Bob" &&
        message.text === replyText &&
        message.replyTo?.id === aliceMessage.id;
    });

    await emitWithAck(bob, "message:create", { type: "text", text: replyText, replyToId: aliceMessage.id });
    const bobReply = await replyReceivedByAlice;

    const reactionReceivedByBob = waitForEvent(bob, "message:updated", (message) => {
      return message.id === bobReply.id && message.reactions?.["🔥"]?.includes("Alice");
    });
    await emitWithAck(alice, "message:react", { messageId: bobReply.id, emoji: "🔥" });
    await reactionReceivedByBob;

    const editReceivedByAlice = waitForEvent(alice, "message:updated", (message) => {
      return message.id === bobReply.id && message.text === editedText && message.editedAt;
    });
    await emitWithAck(bob, "message:edit", { messageId: bobReply.id, text: editedText });
    await editReceivedByAlice;

    const deleteReceivedByAlice = waitForEvent(alice, "message:updated", (message) => {
      return message.id === bobReply.id && message.deleted === true;
    });
    await emitWithAck(bob, "message:delete", { messageId: bobReply.id });
    await deleteReceivedByAlice;

    console.log("Smoke test passed: join, reply, react, edit, delete, and live delivery work.");
  } finally {
    alice.disconnect();
    bob.disconnect();
  }
}

function createClient(username) {
  return io(url, {
    auth: { username },
    forceNew: true,
    reconnection: false,
    transports: ["websocket", "polling"]
  });
}

function waitForConnect(client) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out connecting to ${url}`)), 5000);
    client.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    client.once("connect_error", reject);
  });
}

function emitWithAck(client, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event} ack`)), 5000);
    client.emit(event, payload, (reply) => {
      clearTimeout(timer);
      if (!reply?.ok) {
        reject(new Error(reply?.error || `${event} failed`));
        return;
      }
      resolve(reply);
    });
  });
}

function waitForEvent(client, event, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 5000);
    client.on(event, (payload) => {
      if (predicate(payload)) {
        clearTimeout(timer);
        resolve(payload);
      }
    });
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
