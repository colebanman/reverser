function updateUI() {
  chrome.runtime.sendMessage({ type: 'get_status' }, (response) => {
    if (!response) return;
    
    const hostStatus = document.getElementById('host-status');
    hostStatus.textContent = response.nativeConnected ? 'Connected' : 'Disconnected';
    hostStatus.className = `tag ${response.nativeConnected ? 'tag-green' : 'tag-red'}`;

    const sessionStatus = document.getElementById('session-status');
    const isAttached = response.attachedTabs && response.attachedTabs.length > 0;
    sessionStatus.textContent = isAttached ? 'Active' : 'Inactive';
    sessionStatus.className = `tag ${isAttached ? 'tag-blue' : 'tag-red'}`;

    const tabId = document.getElementById('tab-id');
    tabId.textContent = isAttached ? response.attachedTabs[0].tabId : 'None';
  });
}

function addLog(msg) {
  const logDiv = document.getElementById('log');
  const entry = document.createElement('div');
  entry.className = 'log-entry';
  entry.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logDiv.prepend(entry);
}

document.getElementById('reconnect').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'reconnect_native' });
  addLog('Attempting to reconnect native host...');
});

// Listen for updates from background
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'log') addLog(msg.text);
  if (msg.type === 'status_update') updateUI();
});

// Initial load
updateUI();
setInterval(updateUI, 2000);
