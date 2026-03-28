/**
 * transcribe.js — Groq Whisper Large v3 Turbo integration
 * Handles chunked transcription and reassembly
 */

const Transcribe = (() => {
  const GROQ_API_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
  const MODEL = 'whisper-large-v3-turbo';

  /**
   * Transcribe a single audio file (or chunk)
   * @param {Blob} audioBlob - Audio data
   * @param {string} filename - Original filename
   * @param {string} [language] - Optional language hint
   * @returns {Promise<{text: string, segments: Array}>}
   */
  async function transcribeChunk(audioBlob, filename, language = null) {
    const apiKey = Settings.get('groqKey');
    const workerUrl = Settings.get('workerUrl');

    const formData = new FormData();
    formData.append('file', audioBlob, filename);
    formData.append('model', MODEL);
    formData.append('response_format', 'verbose_json');
    formData.append('timestamp_granularities[]', 'segment');

    if (language) {
      formData.append('language', language);
    }

    let response;
    if (apiKey) {
      // Direct Groq API call with user's own key
      response = await fetch(GROQ_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
        },
        body: formData,
      });
    } else {
      // Use worker proxy with server default key
      response = await fetch(`${workerUrl}/api/transcribe`, {
        method: 'POST',
        body: formData,
      });
    }

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Transcription error (${response.status}): ${error}`);
    }

    return response.json();
  }

  /**
   * Transcribe a full audio file, handling chunking if needed
   * @param {Object} fileEntry - From Upload module
   * @param {Function} onProgress - Progress callback (0-1)
   * @returns {Promise<{text: string, segments: Array, duration: number}>}
   */
  async function transcribeFile(fileEntry, onProgress = () => {}) {
    const chunks = Upload.chunkFile(fileEntry.file);
    const results = [];
    let timeOffset = 0;

    for (let i = 0; i < chunks.length; i++) {
      const chunkName = chunks.length > 1
        ? `${fileEntry.name}_chunk${i + 1}.${getExtension(fileEntry.name)}`
        : fileEntry.name;

      const result = await transcribeChunk(chunks[i], chunkName);
      
      // Offset timestamps for subsequent chunks
      if (timeOffset > 0 && result.segments) {
        result.segments = result.segments.map(seg => ({
          ...seg,
          start: seg.start + timeOffset,
          end: seg.end + timeOffset,
        }));
      }

      // Estimate chunk duration for offset calculation
      if (result.duration) {
        timeOffset += result.duration;
      } else if (result.segments?.length > 0) {
        const lastSeg = result.segments[result.segments.length - 1];
        timeOffset = lastSeg.end;
      }

      results.push(result);
      onProgress((i + 1) / chunks.length);
    }

    // Reassemble
    const fullText = results.map(r => r.text).join(' ');
    const allSegments = results.flatMap(r => r.segments || []);
    const totalDuration = timeOffset || results.reduce((sum, r) => sum + (r.duration || 0), 0);

    return {
      text: fullText,
      segments: allSegments,
      duration: totalDuration,
    };
  }

  /**
   * Transcribe multiple files in order
   * @param {Array} fileEntries - Ordered list from Upload module
   * @param {Function} onFileProgress - Per-file progress callback (fileIndex, progress)
   * @param {Function} onLog - Log callback
   * @returns {Promise<Array<{filename: string, text: string, segments: Array, duration: number}>>}
   */
  async function transcribeAll(fileEntries, onFileProgress = () => {}, onLog = () => {}) {
    const transcripts = [];

    for (let i = 0; i < fileEntries.length; i++) {
      const entry = fileEntries[i];
      onLog(`Transcribing ${entry.name}...`);

      try {
        const result = await transcribeFile(entry, (p) => {
          onFileProgress(i, p, fileEntries.length);
        });

        transcripts.push({
          filename: entry.name,
          ...result,
        });

        onLog(`✅ ${entry.name} — ${formatDuration(result.duration)}, ${result.text.split(' ').length} words`);
      } catch (error) {
        onLog(`❌ ${entry.name} — ${error.message}`, 'error');
        throw error;
      }
    }

    return transcripts;
  }

  /**
   * Merge multiple transcripts into a single document
   */
  function mergeTranscripts(transcripts) {
    let merged = '';
    let totalDuration = 0;

    for (const t of transcripts) {
      if (transcripts.length > 1) {
        merged += `\n\n--- ${t.filename} ---\n\n`;
      }
      merged += t.text;
      totalDuration += t.duration || 0;
    }

    return {
      text: merged.trim(),
      totalDuration,
      fileCount: transcripts.length,
      wordCount: merged.trim().split(/\s+/).length,
    };
  }

  function formatDuration(seconds) {
    if (!seconds) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  function getExtension(filename) {
    return filename.split('.').pop() || 'mp3';
  }

  return {
    transcribeChunk,
    transcribeFile,
    transcribeAll,
    mergeTranscripts,
    formatDuration,
  };
})();
