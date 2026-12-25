"use strict";

const $ = (id) => document.getElementById(id);

const list = $("chat-messages");
const form = $("chat-form");
const input = $("chat-input");
const highlight = $("chat-highlight");
const sendButton = $("chat-send");
const notice = $("chat-notice");

const messages = new Map();
const deleted = new Set();

let identityName = "";
let isOwner = false;
let socket = null;
let reconnectDelay = 1000;
let reconnectTimer = null;
let historyLoaded = false;
let hasMoreHistory = false;
let loadingOlder = false;
let canSend = true;
let pendingBody = null;
let hadConnection = false;
let reconnecting = false;
let nextEventId = Math.floor(Date.now() * 1000);

const dateFormat = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});

const publicCommands = new Set([
  "/help",
]);

const ownerCommands = new Set([
  "/help",
  "/ban",
  "/unban",
  "/rename",
  "/name",
  "/delete",
  "/delete-last",
  "/clear",
]);

function formatDisplayName(name) {
  const base = name.replace(/-[A-Z0-9]{5,}$/, "");

  return base.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
}

function updateCommandHighlight() {
  if (!input || !highlight) return;

  const value = input.value;
  const match = value.match(/^(\S+)([\s\S]*)$/);

  highlight.replaceChildren();

  if (!match) {
    highlight.textContent = value || "\u200b";
    return;
  }

  const [, firstWord, remainder] = match;
  const commands = isOwner ? ownerCommands : publicCommands;

  if (commands.has(firstWord)) {
    const command = document.createElement("span");

    command.className = "chat-highlight-command";
    command.textContent = firstWord;

    highlight.append(command);
    highlight.append(document.createTextNode(remainder));
  } else {
    highlight.textContent = value;
  }
}

function syncHighlightScroll() {
  if (!input || !highlight) return;

  highlight.scrollTop = input.scrollTop;
  highlight.scrollLeft = input.scrollLeft;
}

function updateInputHighlight() {
  updateCommandHighlight();
  syncHighlightScroll();
}

function setNotice(value) {
  if (notice) notice.textContent = value;
}

function updateComposer() {
  if (!input) return;

  const connected = socket?.readyState === WebSocket.OPEN;

  input.disabled =
    !connected ||
    !canSend ||
    pendingBody !== null;

  if (sendButton) {
    sendButton.disabled =
      !connected ||
      !canSend ||
      pendingBody !== null ||
      !input.value.trim();
  }
}

function localDayKey(timestamp) {
  const date = new Date(timestamp * 1000);

  return [
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ].join("-");
}

function dateLabel(timestamp) {
  const date = new Date(timestamp * 1000);
  const now = new Date();

  const today = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  );

  const day = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );

  const difference = Math.round(
    (today - day) / 86_400_000,
  );

  if (difference === 0) return "Today";
  if (difference === 1) return "Yesterday";

  return dateFormat.format(date);
}

function createDateDivider(timestamp) {
  const item = document.createElement("li");

  item.className = "chat-date";
  item.textContent = dateLabel(timestamp);

  return item;
}

function createMessage(message, showName) {
  const item = document.createElement("li");
  item.dataset.id = String(message.id);

  if (message.kind === "event") {
    item.className = `chat-event chat-event--${message.level || "info"}`;
    item.textContent = message.body;
    return item;
  }

  item.className = "chat-message";

  if (message.name === identityName) {
    item.classList.add("is-own");
  }

  if (showName) {
    const name = document.createElement("span");

    name.className = "chat-message-name";
    name.textContent = formatDisplayName(message.name);
    name.title = message.name;

    item.append(name);
  }

  const body = document.createElement("div");

  body.className = "chat-message-body";
  body.textContent = message.body;

  item.append(body);

  return item;
}

function renderMessages(forceBottom = false, preserve = null) {
  if (!list) return;

  const previousHeight = preserve?.height ?? list.scrollHeight;

  const wasAtBottom =
    list.scrollHeight -
    list.scrollTop -
    list.clientHeight < 100;

  const previousTop = preserve?.top ?? list.scrollTop;

  const ordered = [...messages.values()].sort(
    (a, b) => a.created_at - b.created_at || a.id - b.id,
  );

  const fragment = document.createDocumentFragment();

  let previous = null;
  let previousDay = "";

  if (ordered.length === 0) {
    const empty = document.createElement("li");

    empty.className = "chat-placeholder";
    empty.textContent = historyLoaded
      ? "No messages yet, start the conversation"
      : "Loading...";

    fragment.append(empty);
  }

  for (const message of ordered) {
    const day = localDayKey(message.created_at);

    if (day !== previousDay) {
      fragment.append(createDateDivider(message.created_at));

      previousDay = day;
      previous = null;
    }

    const isEvent = message.kind === "event";
    const showName =
      !isEvent &&
      (!previous || previous.name !== message.name);

    fragment.append(createMessage(message, showName));
    previous = isEvent ? null : message;
  }

  list.replaceChildren(fragment);

  if (forceBottom || wasAtBottom) {
    list.scrollTop = list.scrollHeight;
  } else if (preserve) {
    list.scrollTop =
      previousTop + (list.scrollHeight - previousHeight);
  } else {
    list.scrollTop = previousTop;
  }
}

function addMessage(message) {
  if (
    !message ||
    !Number.isSafeInteger(message.id) ||
    deleted.has(message.id) ||
    typeof message.body !== "string" ||
    !Number.isFinite(message.created_at)
  ) {
    return;
  }

  if (
    message.kind !== "event" &&
    typeof message.name !== "string"
  ) {
    return;
  }

  messages.set(message.id, message);

  if (messages.size > 1000) {
    const oldest = [...messages.values()]
      .sort((a, b) => a.created_at - b.created_at || a.id - b.id)
      .slice(0, messages.size - 1000);

    for (const message of oldest) {
      messages.delete(message.id);
    }
  }

  renderMessages();
}

function addSystemEvent(body, level = "info", createdAt = Date.now() / 1000) {
  addMessage({
    id: nextEventId++,
    kind: "event",
    body,
    level,
    created_at: createdAt,
  });
}

async function loadHistory() {
  try {
    const response = await fetch(
      "/api/chat/messages?limit=100",
      {
        credentials: "same-origin",
        cache: "no-store",
      },
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const history = await response.json();

    if (!Array.isArray(history.messages)) {
      throw new Error("Invalid history response");
    }

    for (const message of history.messages) {
      if (!deleted.has(message.id)) {
        messages.set(message.id, message);
      }
    }

    hasMoreHistory = history.has_more === true;
    historyLoaded = true;

    renderMessages(true);
  } catch (error) {
    console.warn("Chat history:", error);

    historyLoaded = true;
    renderMessages();

    setNotice("Couldn't load conversation history");
    addSystemEvent("Couldn't load conversation history", "error");
  }
}

async function loadOlder() {
  if (
    !hasMoreHistory ||
    loadingOlder ||
    messages.size === 0
  ) {
    return;
  }

  const databaseIds = [...messages.values()]
    .filter((message) => message.kind !== "event")
    .map((message) => message.id);

  if (databaseIds.length === 0) return;

  const remaining = 1000 - messages.size;

  if (remaining <= 0) {
    hasMoreHistory = false;
    return;
  }

  const before = Math.min(...databaseIds);

  if (!Number.isSafeInteger(before) || before <= 1) {
    hasMoreHistory = false;
    return;
  }

  loadingOlder = true;

  const preserve = {
    height: list.scrollHeight,
    top: list.scrollTop,
  };

  try {
    const response = await fetch(
      `/api/chat/messages?limit=${Math.min(100, remaining)}&before=${before}`,
      {
        credentials: "same-origin",
        cache: "no-store",
      },
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const history = await response.json();

    if (!Array.isArray(history.messages)) {
      throw new Error("Invalid history response");
    }

    for (const message of history.messages) {
      if (!deleted.has(message.id)) {
        messages.set(message.id, message);
      }
    }

    hasMoreHistory = history.has_more === true;

    renderMessages(false, preserve);
  } catch (error) {
    console.warn("Older messages:", error);
    setNotice("Couldn't load older messages");
  } finally {
    loadingOlder = false;
  }
}

function handleEvent(event) {
  switch (event.type) {
    case "ready":
      if (typeof event.name === "string") {
        identityName = event.name;
      }

      isOwner = event.is_owner === true;
      canSend = event.can_send === true;

      if (document.body) {
        document.body.dataset.owner = String(isOwner);
      }

      updateCommandHighlight();
      updateComposer();
      break;

    case "message":
      if (
        pendingBody !== null &&
        event.message?.name === identityName &&
        event.message?.body === pendingBody
      ) {
        input.value = "";
        input.style.height = "auto";
        pendingBody = null;
        updateInputHighlight();
        updateComposer();
      }

      addMessage(event.message);
      break;

    case "notice":
      if (pendingBody?.startsWith("/")) {
        input.value = "";
        input.style.height = "auto";
        pendingBody = null;
        updateInputHighlight();
        updateComposer();
      }

      addSystemEvent(
        event.body,
        event.level || "info",
        Number.isFinite(event.created_at)
          ? event.created_at
          : Date.now() / 1000,
      );
      break;

    case "deleted":
      if (pendingBody?.startsWith("/")) {
        input.value = "";
        input.style.height = "auto";
        pendingBody = null;
        updateInputHighlight();
        updateComposer();
      }

      if (Number.isSafeInteger(event.id)) {
        deleted.add(event.id);
        messages.delete(event.id);
        renderMessages();
      }
      break;

    case "renamed":
      if (identityName === event.old_name) {
        identityName = event.new_name;
        renderMessages();
      }
      break;

    case "banned":
      if (identityName === event.name) {
        canSend = false;
        updateComposer();
      }
      break;

    case "unbanned":
      if (identityName === event.name) {
        canSend = true;
        updateComposer();
      }
      break;

    case "cleared":
      messages.clear();
      deleted.clear();
      historyLoaded = true;
      renderMessages();
      break;

    case "error":
      pendingBody = null;

      if (event.code === "banned") {
        canSend = false;
      }

      updateComposer();
      setNotice(event.message || "The server rejected that request");
      addSystemEvent(
        event.message || "The server rejected that request",
        "error",
      );
      break;
  }
}

function connect() {
  clearTimeout(reconnectTimer);

  const scheme =
    location.protocol === "https:" ? "wss:" : "ws:";

  const next = new WebSocket(
    `${scheme}//${location.host}/api/chat/ws`,
  );

  socket = next;

  next.addEventListener("open", () => {
    if (socket !== next) return;

    reconnectDelay = 1000;

    if (reconnecting) {
      addSystemEvent("Connection restored", "success");
    }

    hadConnection = true;
    reconnecting = false;
    setNotice("");
    updateComposer();
    loadHistory();
  });

  next.addEventListener("message", (event) => {
    if (socket !== next) return;

    try {
      handleEvent(JSON.parse(event.data));
    } catch (error) {
      console.warn("Chat event:", error);
    }
  });

  next.addEventListener("close", () => {
    if (socket !== next) return;

    socket = null;
    pendingBody = null;
    updateComposer();

    if (hadConnection) {
      reconnecting = true;
      addSystemEvent("Reconnecting...", "warning");
    } else {
      addSystemEvent("Couldn't connect to the chat server :<", "error");
    }

    reconnectTimer = setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
  });

  next.addEventListener("error", () => {
    if (socket === next) {
      setNotice("Connection trouble.");
      addSystemEvent("Connection trouble", "warning");
    }
  });
}

function sendMessage() {
  if (!input || !canSend) return;

  const body = input.value.trim();

  if (!body) return;

  if (body.length > 500 && !body.startsWith("/")) {
    setNotice("Messages are limited to 500 characters, yap less");
    return;
  }

  if (socket?.readyState !== WebSocket.OPEN) return;

  pendingBody = body;

  socket.send(JSON.stringify({
    type: "message",
    body,
  }));

  setNotice("");
  updateComposer();
}

if (list) {
  list.addEventListener(
    "scroll",
    () => {
      if (list.scrollTop < 80) loadOlder();
    },
    { passive: true },
  );
}

if (form) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage();
  });
}

if (input) {
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 128)}px`;

    updateInputHighlight();
    updateComposer();
  });

  input.addEventListener("scroll", syncHighlightScroll, {
    passive: true,
  });

  input.addEventListener("keydown", (event) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.isComposing
    ) {
      event.preventDefault();
      sendMessage();
    }
  });
}

if (!list) {
  console.error("Chat: missing #chat-messages");
} else {
  updateComposer();
  updateInputHighlight();

  const promise = (async () => {
    try {
      const response = await fetch(
        "/api/chat/session",
        {
          credentials: "same-origin",
          cache: "no-store",
        },
      );

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const session = await response.json();

      identityName = session.name;
      isOwner = session.owner === true;
      canSend = session.banned !== true;

      if (document.body) {
        document.body.dataset.owner = String(isOwner);
      }

      updateCommandHighlight();
      updateComposer();
      connect();
    } catch (error) {
      console.warn("Chat session:", error);
      setNotice("Couldn't create a chat session");
      addSystemEvent("Couldn't create a chat session", "error");
    }
  })();

  window.waitForPageLoad?.(promise);
}
