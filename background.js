// Closes any tab that navigates to YouTube Shorts or to Instagram.
// Regular YouTube videos (youtube.com/watch?v=...) are not affected.

function shouldClose(url) {
  try {
    const u = new URL(url);
    const onYouTube = /(^|\.)youtube\.com$/.test(u.hostname);
    const onShorts = /^\/shorts(\/|$)/.test(u.pathname);
    const onInstagram = /(^|\.)instagram\.com$/.test(u.hostname);
    return (onYouTube && onShorts) || onInstagram;
  } catch {
    return false;
  }
}

// Fires on full page loads AND on in-page navigation
// (e.g. clicking a Short from the YouTube home page without a reload).
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const url = changeInfo.url || tab.url;
  if (url && shouldClose(url)) {
    chrome.tabs.remove(tabId).catch(() => {});
  }
});
