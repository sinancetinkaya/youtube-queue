const urlInput = document.getElementById("urlInput");
const addBtn = document.getElementById("addBtn");
const clearBtn = document.getElementById("clearBtn");
const autoPauseToggle = document.getElementById("autoPauseToggle");
const prevBtn = document.getElementById("prevBtn");
const playBtn = document.getElementById("playBtn");
const playBtnIcon = document.getElementById("playBtnIcon");
const nextBtn = document.getElementById("nextBtn");
const queueList = document.getElementById("queueList");
const statusEl = document.getElementById("status");

const PLAY_PATH = "M8 5v14l11-7z";
const PAUSE_PATH = "M6 5h4v14H6zm8 0h4v14h-4z";

let currentQueue = [];
let currentPlayingUrl = null;
let isCurrentlyPlaying = false;
let isSyncingFromStorage = false;
let draggedIndex = null;

function setStatus(msg) {
  statusEl.textContent = msg || "";
}

function updatePlayPauseButton(playing) {
  isCurrentlyPlaying = Boolean(playing);
  const pathEl = playBtnIcon.querySelector("path");
  if (pathEl) {
    pathEl.setAttribute("d", isCurrentlyPlaying ? PAUSE_PATH : PLAY_PATH);
  }
  const label = isCurrentlyPlaying ? "Pause" : "Play Queue";
  playBtn.title = label;
  playBtn.setAttribute("aria-label", label);
}

function renderQueue(queue, currentUrl = currentPlayingUrl, playing = isCurrentlyPlaying) {
  currentQueue = Array.isArray(queue) ? queue : [];
  currentPlayingUrl = currentUrl || null;
  updatePlayPauseButton(playing);
  queueList.innerHTML = "";

  if (!currentQueue.length) {
    const empty = document.createElement("li");
    empty.textContent = "Queue is empty.";
    queueList.appendChild(empty);
    return;
  }

  currentQueue.forEach((item, index) => {
    const li = document.createElement("li");
    li.draggable = true;
    const isCurrent = Boolean(currentPlayingUrl && item.url === currentPlayingUrl);
    if (isCurrent) {
      li.classList.add("playing");
    }

    li.addEventListener("dragstart", (e) => {
      draggedIndex = index;
      li.classList.add("dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(index));
      }
    });

    li.addEventListener("dragend", () => {
      draggedIndex = null;
      li.classList.remove("dragging");
      queueList.querySelectorAll("li.drag-over").forEach((el) => el.classList.remove("drag-over"));
    });

    li.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (draggedIndex === null || draggedIndex === index) return;
      queueList.querySelectorAll("li.drag-over").forEach((el) => el.classList.remove("drag-over"));
      li.classList.add("drag-over");
    });

    li.addEventListener("drop", async (e) => {
      e.preventDefault();
      li.classList.remove("drag-over");
      const fromIdx = draggedIndex !== null ? draggedIndex : Number(e.dataTransfer?.getData("text/plain"));
      if (Number.isNaN(fromIdx) || fromIdx === index || fromIdx < 0 || fromIdx >= currentQueue.length) {
        return;
      }

      const reordered = [...currentQueue];
      const [moved] = reordered.splice(fromIdx, 1);
      reordered.splice(index, 0, moved);
      draggedIndex = null;

      renderQueue(reordered, currentPlayingUrl, isCurrentlyPlaying);
      await browser.runtime.sendMessage({ type: "REORDER_QUEUE", queue: reordered });
    });

    const handle = document.createElement("span");
    handle.className = "drag-handle";
    handle.textContent = "⋮";
    handle.title = "Drag to reorder";

    const displayTitle = item.title || item.url;
    const linkSpan = document.createElement("span");
    linkSpan.className = "url";
    linkSpan.title = `${isCurrent ? (isCurrentlyPlaying ? "Now Playing: " : "Paused: ") : ""}${displayTitle}\n${item.url}`;
    linkSpan.textContent = isCurrent ? `${isCurrentlyPlaying ? "▶" : "❚❚"} ${displayTitle}` : displayTitle;

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const itemPlayBtn = document.createElement("button");
    itemPlayBtn.className = "btn-item-play";
    itemPlayBtn.type = "button";
    itemPlayBtn.textContent = isCurrent ? (isCurrentlyPlaying ? "Pause" : "Play") : "Play";
    itemPlayBtn.addEventListener("click", async () => {
      itemPlayBtn.disabled = true;
      try {
        const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (isCurrent) {
          const res = await browser.runtime.sendMessage({
            type: "TOGGLE_PLAY_PAUSE",
            tabId: activeTab?.id ?? null
          });
          if (res?.ok) {
            renderQueue(currentQueue, res.currentUrl ?? currentPlayingUrl, Boolean(res.isPlaying));
          } else {
            setStatus(res?.reason || "Could not toggle playback.");
          }
          return;
        }

        const res = await browser.runtime.sendMessage({
          type: "PLAY_ITEM",
          url: item.url,
          tabId: activeTab?.id ?? null
        });
        if (!res?.ok) {
          setStatus(res?.reason || "Could not play URL.");
          return;
        }
        window.close();
      } catch (err) {
        setStatus(err?.message || "Failed to toggle playback.");
      } finally {
        itemPlayBtn.disabled = false;
      }
    });

    const removeBtn = document.createElement("button");
    removeBtn.className = "btn-remove";
    removeBtn.type = "button";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", async () => {
      removeBtn.disabled = true;
      try {
        const res = await browser.runtime.sendMessage({
          type: "REMOVE_FROM_QUEUE",
          url: item.url
        });
        if (res?.ok) {
          renderQueue(
            res.queue || [],
            res.currentUrl ?? null,
            Boolean(res.isPlaying)
          );
        } else {
          setStatus(res?.reason || "Could not remove item.");
        }
      } catch (err) {
        setStatus(err?.message || "Failed to remove item.");
      } finally {
        removeBtn.disabled = false;
      }
    });

    actions.appendChild(itemPlayBtn);
    actions.appendChild(removeBtn);

    li.appendChild(handle);
    li.appendChild(linkSpan);
    li.appendChild(actions);
    queueList.appendChild(li);
  });
}

async function loadQueue() {
  if (isSyncingFromStorage) return;
  isSyncingFromStorage = true;
  try {
    const res = await browser.runtime.sendMessage({ type: "GET_QUEUE" });
    autoPauseToggle.checked = Boolean(res?.autoPauseOnSwitch);
    renderQueue(res?.queue || [], res?.currentUrl || null, Boolean(res?.isPlaying));
  } finally {
    isSyncingFromStorage = false;
  }
}

clearBtn.addEventListener("click", async () => {
  clearBtn.disabled = true;
  try {
    const res = await browser.runtime.sendMessage({ type: "CLEAR_QUEUE" });
    if (res?.ok) {
      setStatus("");
      renderQueue([], null, false);
    }
  } finally {
    clearBtn.disabled = false;
  }
});

autoPauseToggle.addEventListener("change", async () => {
  await browser.runtime.sendMessage({
    type: "SET_AUTO_PAUSE",
    enabled: autoPauseToggle.checked
  });
});

addBtn.addEventListener("click", async () => {
  const raw = urlInput.value.trim();
  if (!raw) return;

  const res = await browser.runtime.sendMessage({ type: "ADD_TO_QUEUE", url: raw });
  if (!res?.ok) {
    setStatus(res?.reason || "Could not add URL.");
    return;
  }
  setStatus("");
  urlInput.value = "";
  renderQueue(res.queue || [], currentPlayingUrl, isCurrentlyPlaying);
});

prevBtn.addEventListener("click", async () => {
  const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  const res = await browser.runtime.sendMessage({
    type: "PLAY_PREV",
    tabId: activeTab?.id ?? null
  });
  if (!res?.ok) {
    setStatus(res?.reason || "Queue is empty.");
    return;
  }
  window.close();
});

playBtn.addEventListener("click", async () => {
  const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  const res = await browser.runtime.sendMessage({
    type: "TOGGLE_PLAY_PAUSE",
    tabId: activeTab?.id ?? null
  });
  if (!res?.ok) {
    setStatus(res?.reason || "Queue is empty.");
    return;
  }
  if (typeof res.isPlaying === "boolean" && !res.nextUrl) {
    renderQueue(currentQueue, res.currentUrl ?? currentPlayingUrl, res.isPlaying);
    return;
  }
  window.close();
});

nextBtn.addEventListener("click", async () => {
  const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  const res = await browser.runtime.sendMessage({
    type: "PLAY_NEXT",
    tabId: activeTab?.id ?? null
  });
  if (!res?.ok) {
    setStatus(res?.reason || "Queue is empty.");
    return;
  }
  window.close();
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.ytQueue && !isSyncingFromStorage) {
    renderQueue(changes.ytQueue.newValue || [], currentPlayingUrl, isCurrentlyPlaying);
  }
});

loadQueue();
