/**
 * drive.js — Google Drive OAuth2 + export
 * Uses implicit flow (browser-side, no server needed)
 */

const Drive = (() => {
  // Google OAuth2 config — replace CLIENT_ID with your own
  const CLIENT_ID = '413517340683-qb0psq2bfckq447ncdl6ejamidf14mfb.apps.googleusercontent.com';
  const SCOPES = 'https://www.googleapis.com/auth/drive.file';
  const DISCOVERY_DOC = 'https://www.googleapis.com/discovery/v1/apis/drive/v3/rest';

  let pickerApiLoaded = false;
  let gapiLoaded = false;
  let tokenClient = null;

  /**
   * Initialize Google API client
   */
  async function init() {
    // Load Google API script
    await loadScript('https://apis.google.com/js/api.js');
    await loadScript('https://accounts.google.com/gsi/client');

    await new Promise((resolve) => {
      gapi.load('client:picker', resolve);
    });

    await gapi.client.init({});
    await gapi.client.load(DISCOVERY_DOC);

    pickerApiLoaded = true;
    gapiLoaded = true;
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  /**
   * Start OAuth2 flow
   */
  async function connect() {
    if (typeof google === 'undefined') {
      await init();
    }

    return new Promise((resolve, reject) => {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPES,
        callback: (response) => {
          if (response.error) {
            reject(new Error(response.error));
            return;
          }

          // Store token with expiry
          Settings.set('driveToken', response.access_token);
          Settings.set('driveTokenExpiry', Date.now() + (response.expires_in * 1000));

          resolve(response.access_token);
        },
      });

      tokenClient.requestAccessToken();
    });
  }

  /**
   * Open Google Drive folder picker
   */
  async function pickFolder() {
    const token = Settings.get('driveToken');
    if (!token) {
      await connect();
    }

    if (!pickerApiLoaded) {
      await init();
    }

    return new Promise((resolve) => {
      const picker = new google.picker.PickerBuilder()
        .setOAuthToken(Settings.get('driveToken'))
        .addView(new google.picker.DocsView()
          .setIncludeFolders(true)
          .setSelectFolderEnabled(true)
          .setMimeTypes('application/vnd.google-apps.folder'))
        .setCallback((data) => {
          if (data.action === google.picker.Action.PICKED) {
            const folder = data.docs[0];
            Settings.set('driveFolderId', folder.id);
            Settings.set('driveFolderName', folder.name);
            resolve({ id: folder.id, name: folder.name });
          } else if (data.action === google.picker.Action.CANCEL) {
            resolve(null);
          }
        })
        .build();

      picker.setVisible(true);
    });
  }

  /**
   * Create a Google Doc with the given content
   * @param {string} title - Document title
   * @param {string} content - Markdown content (will be converted)
   * @returns {Promise<{id: string, url: string}>}
   */
  async function createDoc(title, content) {
    const token = Settings.get('driveToken');
    if (!token) throw new Error('Not connected to Google Drive');

    const folderId = Settings.get('driveFolderId');

    // Create the document
    const createResponse = await fetch('https://docs.googleapis.com/v1/documents', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title }),
    });

    if (!createResponse.ok) {
      throw new Error(`Failed to create doc: ${createResponse.statusText}`);
    }

    const doc = await createResponse.json();

    // Insert content
    const requests = buildDocRequests(content);
    if (requests.length > 0) {
      await fetch(`https://docs.googleapis.com/v1/documents/${doc.documentId}:batchUpdate`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ requests }),
      });
    }

    // Move to folder if specified
    if (folderId) {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${doc.documentId}?addParents=${folderId}&fields=id`,
        {
          method: 'PATCH',
          headers: { 'Authorization': `Bearer ${token}` },
        }
      );
    }

    return {
      id: doc.documentId,
      url: `https://docs.google.com/document/d/${doc.documentId}/edit`,
    };
  }

  /**
   * Upload a markdown file to Drive
   */
  async function uploadMarkdown(title, content) {
    const token = Settings.get('driveToken');
    if (!token) throw new Error('Not connected to Google Drive');

    const folderId = Settings.get('driveFolderId');
    const metadata = {
      name: `${title}.md`,
      mimeType: 'text/markdown',
    };

    if (folderId) {
      metadata.parents = [folderId];
    }

    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', new Blob([content], { type: 'text/markdown' }));

    const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` },
      body: form,
    });

    if (!response.ok) {
      throw new Error(`Failed to upload markdown: ${response.statusText}`);
    }

    const file = await response.json();
    return {
      id: file.id,
      url: `https://drive.google.com/file/d/${file.id}/view`,
    };
  }

  /**
   * Export content to Drive based on format selection
   */
  async function exportToGDrive(title, transcript, summary, format, onLog = () => {}) {
    const results = {};
    const timestamp = new Date().toISOString().split('T')[0];
    const fullTitle = `${title} — ${timestamp}`;

    if (format === 'gdoc' || format === 'both') {
      onLog('Creating Google Doc...');
      const content = `# ${fullTitle}\n\n## Summary\n\n${summary}\n\n---\n\n## Full Transcript\n\n${transcript}`;
      results.gdoc = await createDoc(fullTitle, content);
      onLog(`✅ Google Doc created: ${results.gdoc.url}`);
    }

    if (format === 'markdown' || format === 'both') {
      onLog('Uploading Markdown file...');
      const content = `# ${fullTitle}\n\n## Summary\n\n${summary}\n\n---\n\n## Full Transcript\n\n${transcript}`;
      results.markdown = await uploadMarkdown(fullTitle, content);
      onLog(`✅ Markdown uploaded: ${results.markdown.url}`);
    }

    return results;
  }

  /**
   * Convert basic markdown to Google Docs API requests
   */
  function buildDocRequests(markdown) {
    const requests = [];
    let index = 1; // Docs start at index 1

    const lines = markdown.split('\n');

    for (const line of lines) {
      let text = line;
      let style = null;

      // Headers
      if (line.startsWith('### ')) {
        text = line.slice(4);
        style = 'HEADING_3';
      } else if (line.startsWith('## ')) {
        text = line.slice(3);
        style = 'HEADING_2';
      } else if (line.startsWith('# ')) {
        text = line.slice(2);
        style = 'HEADING_1';
      }

      // Insert text
      const insertText = text + '\n';
      requests.push({
        insertText: {
          location: { index },
          text: insertText,
        },
      });

      // Apply heading style if needed
      if (style) {
        requests.push({
          updateParagraphStyle: {
            range: { startIndex: index, endIndex: index + insertText.length },
            paragraphStyle: { namedStyleType: style },
            fields: 'namedStyleType',
          },
        });
      }

      index += insertText.length;
    }

    return requests;
  }

  function isConnected() {
    const token = Settings.get('driveToken');
    const expiry = Settings.get('driveTokenExpiry');
    return token && (!expiry || Date.now() < expiry);
  }

  return {
    init,
    connect,
    pickFolder,
    createDoc,
    uploadMarkdown,
    exportToGDrive,
    isConnected,
  };
})();
