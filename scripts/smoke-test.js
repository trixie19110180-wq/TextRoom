const { io } = require("socket.io-client");

const url = process.env.SMOKE_URL || `http://localhost:${process.env.PORT || 4173}`;
const room = "123456";
const messageText = `smoke ${Date.now()}`;

async function main() {
  const alice = createClient("Alice");
  const bob = createClient("Bob");

  try {
    await Promise.all([waitForConnect(alice), waitForConnect(bob)]);
    await emitWithAck(alice, "room:join", { username: "Alice", room });
    await emitWithAck(bob, "room:join", { username: "Bob", room });

    const receivedByBob = waitForMessage(bob, (message) => {
      return message.type === "text" && message.username === "Alice" && message.text === messageText;
    });

    await emitWithAck(alice, "message:create", { type: "text", text: messageText });
    await receivedByBob;
    console.log("Smoke test passed: join and live message delivery work.");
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

function waitForMessage(client, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for message")), 5000);
    client.on("message:new", (message) => {
      if (predicate(message)) {
        clearTimeout(timer);
        resolve(message);
      }
    });
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
