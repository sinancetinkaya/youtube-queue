const STORAGE_KEY = "ytQueue";
const ACTIVE_PLAY_KEY = "ytQueueActiveTab";
const CURRENT_URL_KEY = "ytQueueCurrentUrl";
const IS_PLAYING_KEY = "ytQueueIsPlaying";
const AUTO_PAUSE_KEY = "ytQueueAutoPauseOnSwitch";

const YT_PATTERNS = [
  "*://*.youtube.com/watch*",
  "*://*.youtube.com/shorts/*",
  "*://youtu.be/*"
];

function normalizeYouTubeUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    let videoId = null;

    if (url.hostname === "youtu.be") {
      videoId = url.pathname.replace(/^\/+/, "").split("/")[0];
    } else if (url.hostname.endsWith("youtube.com")) {
      if (url.pathname === "/watch") {
        videoId = url.searchParams.get("v");
      } else if (url.pathname.startsWith("/shorts/")) {
        videoId = url.pathname.split("/")[2];
      }
    }

    if (!videoId) return null;
    return `https://www.youtube.com/watch?v=${videoId}`;
  } catch {
    return null;
  }
}

function cleanTitle(rawTitle) {
  if (!rawTitle || typeof rawTitle !== "string") return "";
  return rawTitle.replace(/\s+/g, " ").trim();
}

async function getQueue() {
  const data = await browser.storage.local.get(STORAGE_KEY);
  return Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
}

async function getAutoPauseSetting() {
  const data = await browser.storage.local.get(AUTO_PAUSE_KEY);
  return Boolean(data[AUTO_PAUSE_KEY]);
}

async function updateBadge(queue = null) {
  const items = queue ?? (await getQueue());
  const count = items.length;
  await browser.action.setBadgeText({ text: count > 0 ? String(count) : "" });
  await browser.action.setBadgeBackgroundColor({ color: "#cc0000" });
  if (typeof browser.action.setBadgeTextColor === "function") {
    await browser.action.setBadgeTextColor({ color: "#ffffff" });
  }
}

async function setQueue(queue) {
  await browser.storage.local.set({ [STORAGE_KEY]: queue });
  await updateBadge(queue);
}

async function addToQueue(rawUrl, rawTitle = "") {
  const normalized = normalizeYouTubeUrl(rawUrl);
  if (!normalized) return { ok: false, reason: "Not a valid YouTube video URL." };

  const title = cleanTitle(rawTitle) || normalized;
  const queue = await getQueue();
  const existing = queue.find((item) => item.url === normalized);

  if (!existing) {
    queue.push({
      url: normalized,
      title,
      addedAt: Date.now()
    });
    await setQueue(queue);
  } else if (title !== normalized && (!existing.title || existing.title === normalized)) {
    existing.title = title;
    await setQueue(queue);
  }

  return { ok: true, queue };
}

async function findYouTubeTab(preferredTabId = null) {
  if (preferredTabId != null) {
    try {
      const tab = await browser.tabs.get(preferredTabId);
      if (tab && normalizeYouTubeUrl(tab.url)) return tab;
    } catch {
      // Ignore missing tab
    }
  }

  const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (activeTab && normalizeYouTubeUrl(activeTab.url)) return activeTab;

  const ytTabs = await browser.tabs.query({ url: YT_PATTERNS });
  return ytTabs[0] || null;
}

async function removeFromQueue(rawUrl) {
  const normalized = normalizeYouTubeUrl(rawUrl) || rawUrl;
  const queue = await getQueue();
  const filtered = queue.filter(
    (item) => item.url !== normalized && normalizeYouTubeUrl(item.url) !== normalized
  );
  await setQueue(filtered);

  const stateData = await browser.storage.local.get([CURRENT_URL_KEY]);
  const currentNormalized = normalizeYouTubeUrl(stateData[CURRENT_URL_KEY]) || stateData[CURRENT_URL_KEY];
  if (currentNormalized && currentNormalized === normalized) {
    await browser.storage.local.remove([CURRENT_URL_KEY, IS_PLAYING_KEY]);
  }

  return { ok: true, queue: filtered };
}

async function clearQueue() {
  await setQueue([]);
  await browser.storage.local.remove([ACTIVE_PLAY_KEY, CURRENT_URL_KEY, IS_PLAYING_KEY]);
  return { ok: true, queue: [], currentUrl: null, isPlaying: false };
}

async function getCurrentPlayingUrl() {
  const ytTab = await findYouTubeTab();
  const activeNormalized = normalizeYouTubeUrl(ytTab?.url);
  if (activeNormalized) return activeNormalized;

  const data = await browser.storage.local.get(CURRENT_URL_KEY);
  return data[CURRENT_URL_KEY] || null;
}

async function getPlaybackState() {
  const data = await browser.storage.local.get([ACTIVE_PLAY_KEY, CURRENT_URL_KEY, IS_PLAYING_KEY, AUTO_PAUSE_KEY]);
  const ytTab = await findYouTubeTab(data[ACTIVE_PLAY_KEY] ?? null);

  if (ytTab?.id != null && normalizeYouTubeUrl(ytTab.url)) {
    const tabUrl = normalizeYouTubeUrl(ytTab.url);
    try {
      const status = await browser.tabs.sendMessage(ytTab.id, { type: "GET_PLAYBACK_STATE" });
      if (status && typeof status.isPlaying === "boolean") {
        await browser.storage.local.set({
          [ACTIVE_PLAY_KEY]: ytTab.id,
          [CURRENT_URL_KEY]: tabUrl,
          [IS_PLAYING_KEY]: status.isPlaying
        });
        return {
          currentUrl: tabUrl,
          isPlaying: status.isPlaying,
          autoPauseOnSwitch: Boolean(data[AUTO_PAUSE_KEY])
        };
      }
    } catch {
      // Content script may not be ready on this tab; fall back to stored state.
    }
    return {
      currentUrl: tabUrl,
      isPlaying: Boolean(data[IS_PLAYING_KEY]),
      autoPauseOnSwitch: Boolean(data[AUTO_PAUSE_KEY])
    };
  }

  return {
    currentUrl: data[CURRENT_URL_KEY] || null,
    isPlaying: Boolean(data[IS_PLAYING_KEY]),
    autoPauseOnSwitch: Boolean(data[AUTO_PAUSE_KEY])
  };
}

async function playSpecificItem(tabId, rawUrl) {
  const normalized = normalizeYouTubeUrl(rawUrl) || rawUrl;
  if (!normalized) return { ok: false, reason: "Invalid URL." };

  const targetTab = await findYouTubeTab(tabId);
  const targetTabId = targetTab?.id ?? tabId ?? null;

  await browser.storage.local.set({
    [ACTIVE_PLAY_KEY]: targetTabId,
    [CURRENT_URL_KEY]: normalized,
    [IS_PLAYING_KEY]: true
  });

  if (targetTabId != null) {
    await browser.tabs.update(targetTabId, { url: normalized });
  } else {
    const created = await browser.tabs.create({ url: normalized });
    await browser.storage.local.set({ [ACTIVE_PLAY_KEY]: created.id });
  }

  return { ok: true, nextUrl: normalized, isPlaying: true };
}

async function playNextInQueue(tabId, currentUrl = null) {
  let queue = await getQueue();

  if (currentUrl) {
    const normalizedCurrent = normalizeYouTubeUrl(currentUrl) || currentUrl;
    queue = queue.filter((item) => item.url !== normalizedCurrent);
    await setQueue(queue);
  }

  if (queue.length === 0) {
    await browser.storage.local.remove([ACTIVE_PLAY_KEY, CURRENT_URL_KEY, IS_PLAYING_KEY]);
    return { ok: false, reason: "Queue is empty." };
  }

  const nextItem = queue[0];
  return playSpecificItem(tabId, nextItem.url);
}

async function playRelativeInQueue(tabId, direction) {
  const queue = await getQueue();
  if (queue.length === 0) {
    return { ok: false, reason: "Queue is empty." };
  }

  const currentUrl = await getCurrentPlayingUrl();
  const currentIdx = currentUrl ? queue.findIndex((item) => item.url === currentUrl) : -1;

  let targetIdx = 0;
  if (direction === "prev") {
    targetIdx = currentIdx > 0 ? currentIdx - 1 : queue.length - 1;
  } else if (direction === "next") {
    targetIdx = currentIdx >= 0 ? (currentIdx + 1) % queue.length : 0;
  }

  const targetItem = queue[targetIdx];
  return playSpecificItem(tabId, targetItem.url);
}

async function togglePlayPause(tabId = null) {
  const data = await browser.storage.local.get([ACTIVE_PLAY_KEY, CURRENT_URL_KEY]);
  const ytTab = await findYouTubeTab(tabId ?? data[ACTIVE_PLAY_KEY] ?? null);

  if (ytTab?.id != null) {
    try {
      const state = await browser.tabs.sendMessage(ytTab.id, { type: "TOGGLE_PLAY_PAUSE" });
      if (state && typeof state.isPlaying === "boolean") {
        const tabUrl = normalizeYouTubeUrl(ytTab.url) || data[CURRENT_URL_KEY] || null;
        await browser.storage.local.set({
          [ACTIVE_PLAY_KEY]: ytTab.id,
          [CURRENT_URL_KEY]: tabUrl,
          [IS_PLAYING_KEY]: state.isPlaying
        });
        return { ok: true, isPlaying: state.isPlaying, currentUrl: tabUrl };
      }
    } catch {
      // No active video script in target tab; fall through to starting queue.
    }
  }

  return playNextInQueue(ytTab?.id ?? tabId ?? null, null);
}

async function pauseTabVideo(tabId) {
  if (tabId == null) return;
  try {
    await browser.tabs.sendMessage(tabId, { type: "PAUSE_VIDEO" });
    await browser.storage.local.set({ [IS_PLAYING_KEY]: false });
  } catch {
    // Tab may not have content script
  }
}

browser.tabs.onActivated.addListener(async (activeInfo) => {
  const autoPause = await getAutoPauseSetting();
  if (!autoPause) return;

  const data = await browser.storage.local.get([ACTIVE_PLAY_KEY, IS_PLAYING_KEY]);
  const activePlayTabId = data[ACTIVE_PLAY_KEY];
  if (activePlayTabId != null && activePlayTabId !== activeInfo.tabId && data[IS_PLAYING_KEY]) {
    await pauseTabVideo(activePlayTabId);
  }
});

browser.runtime.onInstalled.addListener(() => {
  browser.contextMenus.removeAll().then(() => {
    browser.contextMenus.create({
      id: "yt-queue-add",
      title: "Add to YouTube Queue",
      contexts: ["link"],
      targetUrlPatterns: YT_PATTERNS
    });

    browser.contextMenus.create({
      id: "yt-queue-remove",
      title: "Remove from YouTube Queue",
      contexts: ["link"],
      targetUrlPatterns: YT_PATTERNS
    });
  });
  updateBadge();
});

browser.runtime.onStartup.addListener(() => {
  updateBadge();
});

browser.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "yt-queue-add") {
    await addToQueue(info.linkUrl, info.linkText);
  } else if (info.menuItemId === "yt-queue-remove") {
    await removeFromQueue(info.linkUrl);
  }
});

browser.runtime.onMessage.addListener(async (message, sender) => {
  switch (message.type) {
    case "GET_QUEUE": {
      const state = await getPlaybackState();
      return {
        queue: await getQueue(),
        currentUrl: state.currentUrl,
        isPlaying: state.isPlaying,
        autoPauseOnSwitch: state.autoPauseOnSwitch
      };
    }

    case "ADD_TO_QUEUE":
      return addToQueue(message.url, message.title);

    case "REMOVE_FROM_QUEUE": {
      const result = await removeFromQueue(message.url);
      const state = await getPlaybackState();
      return { ...result, currentUrl: state.currentUrl, isPlaying: state.isPlaying };
    }

    case "CLEAR_QUEUE":
      return clearQueue();

    case "REORDER_QUEUE": {
      const queue = Array.isArray(message.queue) ? message.queue : [];
      await setQueue(queue);
      return { ok: true, queue };
    }

    case "SET_AUTO_PAUSE": {
      const enabled = Boolean(message.enabled);
      await browser.storage.local.set({ [AUTO_PAUSE_KEY]: enabled });
      return { ok: true, autoPauseOnSwitch: enabled };
    }

    case "START_QUEUE": {
      const targetTabId = sender.tab?.id ?? message.tabId ?? null;
      return playNextInQueue(targetTabId, null);
    }

    case "TOGGLE_PLAY_PAUSE": {
      const targetTabId = sender.tab?.id ?? message.tabId ?? null;
      return togglePlayPause(targetTabId);
    }

    case "PLAY_ITEM": {
      const targetTabId = sender.tab?.id ?? message.tabId ?? null;
      return playSpecificItem(targetTabId, message.url);
    }

    case "PLAY_PREV": {
      const targetTabId = sender.tab?.id ?? message.tabId ?? null;
      return playRelativeInQueue(targetTabId, "prev");
    }

    case "PLAY_NEXT": {
      const targetTabId = sender.tab?.id ?? message.tabId ?? null;
      return playRelativeInQueue(targetTabId, "next");
    }

    case "VIDEO_ENDED": {
      const targetTabId = sender.tab?.id ?? null;
      return playNextInQueue(targetTabId, message.url);
    }

    case "VIDEO_STARTED": {
      const normalized = normalizeYouTubeUrl(message.url);
      const update = { [IS_PLAYING_KEY]: true };
      if (normalized) {
        update[CURRENT_URL_KEY] = normalized;
      }
      if (sender.tab?.id != null) {
        update[ACTIVE_PLAY_KEY] = sender.tab.id;
      }
      await browser.storage.local.set(update);
      return { ok: true };
    }

    case "VIDEO_PAUSED": {
      await browser.storage.local.set({ [IS_PLAYING_KEY]: false });
      return { ok: true };
    }

    default:
      return { ok: false, reason: "Unknown message type." };
  }
});

updateBadge();
