/**
 * settings.js — Per-user settings management via localStorage
 * Multi-user: different browser profiles = different users
 */

const Settings = (() => {
  const STORAGE_KEY = 'hanan-transcribe-settings';

  const DEFAULTS = {
    groqKey: '',
    openaiKey: '',
    summarizerUrl: 'http://scotts-mac-mini.local:3100',
    workerUrl: 'https://hanan-transcribe.hanan-57a.workers.dev',
    driveToken: null,
    driveTokenExpiry: null,
    driveFolderId: null,
    driveFolderName: null,
  };

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULTS };
      return { ...DEFAULTS, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULTS };
    }
  }

  function save(settings) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  }

  function get(key) {
    return load()[key];
  }

  function set(key, value) {
    const settings = load();
    settings[key] = value;
    save(settings);
  }

  function isConfigured() {
    // Groq key is optional — server has a default fallback
    return true;
  }

  function getDriveHeaders() {
    const token = get('driveToken');
    if (!token) return null;
    // Check expiry
    const expiry = get('driveTokenExpiry');
    if (expiry && Date.now() > expiry) {
      set('driveToken', null);
      set('driveTokenExpiry', null);
      return null;
    }
    return { Authorization: `Bearer ${token}` };
  }

  // Populate settings modal from stored values
  function populateModal() {
    const s = load();
    document.getElementById('groq-key').value = s.groqKey || '';
    document.getElementById('openai-key').value = s.openaiKey || '';
    document.getElementById('summarizer-url').value = s.summarizerUrl || DEFAULTS.summarizerUrl;
    document.getElementById('worker-url').value = s.workerUrl || DEFAULTS.workerUrl;

    const driveStatus = document.getElementById('drive-status');
    if (s.driveToken) {
      driveStatus.textContent = '✅ Connected to Google Drive';
      driveStatus.style.color = 'var(--success)';
    } else {
      driveStatus.textContent = 'Not connected';
      driveStatus.style.color = '';
    }
  }

  // Save from modal inputs
  function saveFromModal() {
    set('groqKey', document.getElementById('groq-key').value.trim());
    set('openaiKey', document.getElementById('openai-key').value.trim());
    set('summarizerUrl', document.getElementById('summarizer-url').value.trim() || DEFAULTS.summarizerUrl);
    set('workerUrl', document.getElementById('worker-url').value.trim() || DEFAULTS.workerUrl);
  }

  return {
    load,
    save,
    get,
    set,
    isConfigured,
    getDriveHeaders,
    populateModal,
    saveFromModal,
    DEFAULTS,
  };
})();
