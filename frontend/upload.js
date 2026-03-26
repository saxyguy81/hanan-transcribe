/**
 * upload.js — File upload, chunking, and drag-reorder
 */

const Upload = (() => {
  const CHUNK_SIZE = 24 * 1024 * 1024; // 24MB to stay under Groq's 25MB limit
  const AUDIO_TYPES = ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/webm', 'video/mp4'];
  const REF_EXTENSIONS = ['.pdf', '.docx', '.txt', '.doc'];

  let audioFiles = [];
  let refFiles = [];
  let draggedItem = null;

  function init() {
    setupDropzone('audio-dropzone', 'audio-input', handleAudioFiles);
    setupDropzone('ref-dropzone', 'ref-input', handleRefFiles);
  }

  function setupDropzone(zoneId, inputId, handler) {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId);

    zone.addEventListener('click', () => input.click());

    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('drag-over');
    });

    zone.addEventListener('dragleave', () => {
      zone.classList.remove('drag-over');
    });

    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      handler(Array.from(e.dataTransfer.files));
    });

    input.addEventListener('change', () => {
      handler(Array.from(input.files));
      input.value = '';
    });
  }

  function handleAudioFiles(files) {
    const valid = files.filter(f =>
      AUDIO_TYPES.includes(f.type) ||
      /\.(mp3|mp4|m4a|wav)$/i.test(f.name)
    );

    if (valid.length === 0) {
      alert('No valid audio files found. Supported: MP3, MP4, M4A, WAV');
      return;
    }

    for (const file of valid) {
      const entry = {
        id: crypto.randomUUID(),
        file,
        name: file.name,
        size: file.size,
        chunks: Math.ceil(file.size / CHUNK_SIZE),
        needsChunking: file.size > CHUNK_SIZE,
        metadata: null,
      };
      audioFiles.push(entry);
      extractMetadata(entry);
    }

    renderAudioList();
  }

  function handleRefFiles(files) {
    const valid = files.filter(f =>
      REF_EXTENSIONS.some(ext => f.name.toLowerCase().endsWith(ext))
    );

    if (valid.length === 0) {
      alert('No valid reference files. Supported: PDF, DOCX, TXT');
      return;
    }

    for (const file of valid) {
      refFiles.push({
        id: crypto.randomUUID(),
        file,
        name: file.name,
        size: file.size,
      });
    }

    renderRefList();
  }

  async function extractMetadata(entry) {
    // Try to extract creation date from file metadata
    // For now, use lastModified as a fallback
    entry.metadata = {
      lastModified: entry.file.lastModified,
      created: entry.file.lastModified, // Browser doesn't expose creation date
    };
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function renderAudioList() {
    const list = document.getElementById('audio-file-list');
    list.innerHTML = '';

    audioFiles.forEach((entry, index) => {
      const item = document.createElement('div');
      item.className = 'file-item';
      item.draggable = true;
      item.dataset.index = index;

      item.innerHTML = `
        <span class="drag-handle">⠿</span>
        <span class="file-icon">🎵</span>
        <div class="file-info">
          <div class="file-name">${entry.name}</div>
          <div class="file-size">${formatSize(entry.size)}${
            entry.needsChunking
              ? ` <span class="file-chunks">• ${entry.chunks} chunks</span>`
              : ''
          }</div>
        </div>
        <button class="file-remove" data-id="${entry.id}">✕</button>
      `;

      // Drag-and-drop reorder
      item.addEventListener('dragstart', (e) => {
        draggedItem = index;
        item.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      });

      item.addEventListener('dragend', () => {
        item.classList.remove('dragging');
        draggedItem = null;
      });

      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (draggedItem === null || draggedItem === index) return;
        const [moved] = audioFiles.splice(draggedItem, 1);
        audioFiles.splice(index, 0, moved);
        draggedItem = index;
        renderAudioList();
      });

      // Remove button
      item.querySelector('.file-remove').addEventListener('click', (e) => {
        e.stopPropagation();
        audioFiles = audioFiles.filter(f => f.id !== entry.id);
        renderAudioList();
      });

      list.appendChild(item);
    });
  }

  function renderRefList() {
    const list = document.getElementById('ref-file-list');
    list.innerHTML = '';

    refFiles.forEach(entry => {
      const item = document.createElement('div');
      item.className = 'file-item';
      item.innerHTML = `
        <span class="file-icon">📄</span>
        <div class="file-info">
          <div class="file-name">${entry.name}</div>
          <div class="file-size">${formatSize(entry.size)}</div>
        </div>
        <button class="file-remove" data-id="${entry.id}">✕</button>
      `;

      item.querySelector('.file-remove').addEventListener('click', (e) => {
        e.stopPropagation();
        refFiles = refFiles.filter(f => f.id !== entry.id);
        renderRefList();
      });

      list.appendChild(item);
    });
  }

  /**
   * Split a file into chunks for Groq API upload
   * Returns array of Blobs
   */
  function chunkFile(file) {
    if (file.size <= CHUNK_SIZE) return [file];

    const chunks = [];
    let offset = 0;
    while (offset < file.size) {
      chunks.push(file.slice(offset, offset + CHUNK_SIZE));
      offset += CHUNK_SIZE;
    }
    return chunks;
  }

  /**
   * Upload files to the Worker's R2 storage
   */
  async function uploadToR2(onProgress) {
    const workerUrl = Settings.get('workerUrl');
    const results = [];
    const totalFiles = audioFiles.length + refFiles.length;
    let completed = 0;

    // Upload audio files
    for (const entry of audioFiles) {
      const formData = new FormData();
      formData.append('file', entry.file);
      formData.append('type', 'audio');
      formData.append('id', entry.id);

      const response = await fetch(`${workerUrl}/api/upload`, {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`Upload failed for ${entry.name}: ${response.statusText}`);
      }

      const result = await response.json();
      results.push({ ...entry, r2Key: result.key });
      completed++;
      onProgress(completed / totalFiles);
    }

    // Upload reference files
    for (const entry of refFiles) {
      const formData = new FormData();
      formData.append('file', entry.file);
      formData.append('type', 'reference');
      formData.append('id', entry.id);

      const response = await fetch(`${workerUrl}/api/upload`, {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`Upload failed for ${entry.name}: ${response.statusText}`);
      }

      completed++;
      onProgress(completed / totalFiles);
    }

    return results;
  }

  function getAudioFiles() { return [...audioFiles]; }
  function getRefFiles() { return [...refFiles]; }
  function hasFiles() { return audioFiles.length > 0; }

  function smartSort() {
    audioFiles.sort((a, b) => {
      // 1. Sort by metadata creation date if available
      if (a.metadata?.created && b.metadata?.created) {
        const diff = a.metadata.created - b.metadata.created;
        if (diff !== 0) return diff;
      }
      // 2. Natural filename sort
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
    renderAudioList();
  }

  return {
    init,
    getAudioFiles,
    getRefFiles,
    hasFiles,
    chunkFile,
    uploadToR2,
    smartSort,
    CHUNK_SIZE,
  };
})();
