const BRIDGE = 'http://127.0.0.1:47891';
const BRIDGE_TOKEN = '__PEN_HELPER_BRIDGE_TOKEN__';
const GESTURE_POLL_TIMEOUT_MS = 30000;
const GESTURE_RETRY_MS = 1500;
const UPDATE_ALARM = 'pen-helper-update';
const UPDATE_PERIOD_MINUTES = 1;

async function pingBridge(path) {
  if (!BRIDGE_TOKEN || BRIDGE_TOKEN.startsWith('__')) return false;
  try {
    const resp = await fetch(BRIDGE + path, {
      method: 'POST',
      headers: { 'X-Pen-Helper-Token': BRIDGE_TOKEN },
    });
    return resp.ok;
  } catch (_e) {
    return false;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'chrome_active') {
    pingBridge('/chrome-active').then((ok) => sendResponse({ active: ok }));
    return true;
  } else if (msg.type === 'open_pad') {
    pingBridge('/open-pad').then((ok) => sendResponse({ ok }));
    return true;
  } else if (msg.type === 'kbd_paste') {
    pingBridge('/paste').then((ok) => sendResponse({ ok }));
    return true;
  } else if (msg.type === 'kbd_copy') {
    pingBridge('/copy').then((ok) => sendResponse({ ok }));
    return true;
  }
});

// Asks Chrome to look at the local update URL every minute, so a republished
// version is applied without anyone pressing Reload on chrome://extensions.
function penHelperCheckForUpdate() {
  try {
    chrome.runtime.requestUpdateCheck(() => void chrome.runtime.lastError);
  } catch (_e) {
    // Update checks are unavailable in some unpacked sessions.
  }
}
try {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: UPDATE_PERIOD_MINUTES });
  });
  chrome.runtime.onStartup.addListener(() => {
    chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: UPDATE_PERIOD_MINUTES });
    penHelperCheckForUpdate();
  });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === UPDATE_ALARM) penHelperCheckForUpdate();
  });
  chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: UPDATE_PERIOD_MINUTES });
} catch (_e) {
  // Alarms may be missing if the service worker starts without permission.
}

// Long-poll the authenticated local bridge for pen gestures.
let penGesturePolling = false;
async function penGestureLoop() {
  if (penGesturePolling) return;
  if (!BRIDGE_TOKEN || BRIDGE_TOKEN.startsWith('__')) return;
  penGesturePolling = true;
  let cursor = null;
  try {
    while (true) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GESTURE_POLL_TIMEOUT_MS);
      try {
        const query = cursor === null ? '' : '?after=' + encodeURIComponent(cursor);
        const resp = await fetch(BRIDGE + '/gesture' + query, {
          method: 'POST',
          headers: { 'X-Pen-Helper-Token': BRIDGE_TOKEN },
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!resp.ok) throw new Error('gesture bridge unavailable');
        const data = await resp.json();
        cursor = typeof data.cursor === 'string' ? data.cursor : null;
        for (const gesture of data.events || []) {
          try {
            const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
            const tab = tabs && tabs[0];
            if (!tab || tab.id == null) continue;
            try {
              gesture.zoom = await chrome.tabs.getZoom(tab.id);
            } catch (_e) {
              // Zoom is optional; the content script defaults to 1.
            }
            await chrome.tabs.sendMessage(tab.id, { type: 'pen_gesture', gesture });
          } catch (_e) {
            // The active tab may be a Chrome page where extensions cannot run.
          }
        }
      } catch (_e) {
        await new Promise((resolve) => setTimeout(resolve, GESTURE_RETRY_MS));
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    penGesturePolling = false;
  }
}
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'chrome_active') penGestureLoop();
});
chrome.runtime.onInstalled.addListener(() => penGestureLoop());
chrome.runtime.onStartup.addListener(() => penGestureLoop());
chrome.alarms.onAlarm.addListener(() => penGestureLoop());
penGestureLoop();
