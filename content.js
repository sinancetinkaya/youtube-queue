(() => {
  let boundVideo = null;
  let lastNotifiedVideoKey = null;

  function getVideoKey() {
    const url = new URL(window.location.href);
    return url.pathname === "/watch" ? url.searchParams.get("v") : window.location.href;
  }

  function handleVideoEnded() {
    const key = getVideoKey();
    if (lastNotifiedVideoKey === key) return;
    lastNotifiedVideoKey = key;

    browser.runtime.sendMessage({
      type: "VIDEO_ENDED",
      url: window.location.href
    });
  }

  function handleVideoStarted() {
    browser.runtime.sendMessage({
      type: "VIDEO_STARTED",
      url: window.location.href
    });
  }

  function handleVideoPaused() {
    browser.runtime.sendMessage({
      type: "VIDEO_PAUSED",
      url: window.location.href
    });
  }

  function attachVideoListener() {
    const video = document.querySelector("video");
    if (!video || video === boundVideo) return;

    if (boundVideo) {
      boundVideo.removeEventListener("ended", handleVideoEnded);
      boundVideo.removeEventListener("play", handleVideoStarted);
      boundVideo.removeEventListener("pause", handleVideoPaused);
    }

    boundVideo = video;
    lastNotifiedVideoKey = null;
    video.addEventListener("ended", handleVideoEnded);
    video.addEventListener("play", handleVideoStarted);
    video.addEventListener("pause", handleVideoPaused);
  }

  browser.runtime.onMessage.addListener((message) => {
    const video = document.querySelector("video");
    if (!video) return undefined;

    if (message.type === "GET_PLAYBACK_STATE") {
      return Promise.resolve({
        isPlaying: !video.paused && !video.ended
      });
    }

    if (message.type === "PAUSE_VIDEO") {
      if (!video.paused && !video.ended) {
        video.pause();
      }
      return Promise.resolve({ isPlaying: false });
    }

    if (message.type === "TOGGLE_PLAY_PAUSE") {
      if (video.paused || video.ended) {
        return video.play()
          .then(() => ({ isPlaying: true }))
          .catch(() => ({ isPlaying: false }));
      }
      video.pause();
      return Promise.resolve({ isPlaying: false });
    }

    return undefined;
  });

  const observer = new MutationObserver(() => {
    attachVideoListener();
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener("yt-navigate-finish", () => {
    lastNotifiedVideoKey = null;
    attachVideoListener();
    if (document.querySelector("video") && !document.querySelector("video").paused) {
      handleVideoStarted();
    }
  });

  attachVideoListener();
})();
