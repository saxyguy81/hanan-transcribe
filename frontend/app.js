/**
 * app.js — Main application logic
 * Orchestrates the upload → transcribe → summarize → export pipeline
 */

const App = (() => {
  let currentStep = 0;
  const steps = ['step-upload', 'step-configure', 'step-process', 'step-results'];

  // State
  let effort = 'heavy';
  let outputFormat = 'both';
  let transcriptResult = null;
  let summaryResult = null;

  function init() {
    Upload.init();
    setupNavigation();
    setupSettings();
    setupConfig();
    checkFirstRun();
  }

  function checkFirstRun() {
    if (!Settings.isConfigured()) {
      showSettings();
    }
  }

  // ===== Navigation =====

  function setupNavigation() {
    document.getElementById('btn-next').addEventListener('click', nextStep);
    document.getElementById('btn-back').addEventListener('click', prevStep);
    document.getElementById('btn-start').addEventListener('click', startProcessing);
    document.getElementById('btn-new').addEventListener('click', resetApp);
    updateNavButtons();
  }

  function showStep(index) {
    steps.forEach((id, i) => {
      const el = document.getElementById(id);
      el.classList.toggle('active', i === index);
    });
    currentStep = index;
    updateNavButtons();
  }

  function nextStep() {
    if (currentStep === 0 && !Upload.hasFiles()) {
      alert('Please upload at least one audio file');
      return;
    }
    if (currentStep < steps.length - 1) {
      if (currentStep === 0) {
        Upload.smartSort();
      }
      showStep(currentStep + 1);
    }
  }

  function prevStep() {
    if (currentStep > 0) {
      showStep(currentStep - 1);
    }
  }

  function updateNavButtons() {
    const btnBack = document.getElementById('btn-back');
    const btnNext = document.getElementById('btn-next');
    const btnStart = document.getElementById('btn-start');
    const btnNew = document.getElementById('btn-new');

    btnBack.style.display = currentStep > 0 && currentStep < 2 ? '' : 'none';
    btnNext.style.display = currentStep === 0 ? '' : 'none';
    btnStart.style.display = currentStep === 1 ? '' : 'none';
    btnNew.style.display = currentStep === 3 ? '' : 'none';
  }

  // ===== Settings Modal =====

  function setupSettings() {
    const modal = document.getElementById('settings-modal');
    const btn = document.getElementById('settings-btn');
    const close = document.getElementById('settings-close');
    const save = document.getElementById('settings-save');
    const backdrop = modal.querySelector('.modal-backdrop');
    const driveBtn = document.getElementById('drive-connect-btn');

    btn.addEventListener('click', showSettings);
    close.addEventListener('click', hideSettings);
    backdrop.addEventListener('click', hideSettings);
    save.addEventListener('click', () => {
      Settings.saveFromModal();
      hideSettings();
    });

    driveBtn.addEventListener('click', async () => {
      try {
        await Drive.connect();
        Settings.populateModal();
      } catch (err) {
        alert('Failed to connect to Google Drive: ' + err.message);
      }
    });
  }

  function showSettings() {
    Settings.populateModal();
    document.getElementById('settings-modal').style.display = '';
  }

  function hideSettings() {
    document.getElementById('settings-modal').style.display = 'none';
  }

  // ===== Configuration =====

  function setupConfig() {
    // Effort level buttons
    document.querySelectorAll('#effort-group .radio-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#effort-group .radio-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        effort = btn.dataset.value;
      });
    });

    // Output format buttons
    document.querySelectorAll('#format-group .radio-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#format-group .radio-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        outputFormat = btn.dataset.value;
        // Show/hide Drive folder picker
        document.getElementById('drive-folder-card').style.display =
          (outputFormat === 'gdoc' || outputFormat === 'both') ? '' : 'none';
      });
    });

    // Drive folder picker
    document.getElementById('pick-folder-btn').addEventListener('click', async () => {
      try {
        const folder = await Drive.pickFolder();
        if (folder) {
          document.getElementById('selected-folder').textContent = `📁 ${folder.name}`;
        }
      } catch (err) {
        alert('Failed to open folder picker: ' + err.message);
      }
    });

    // Load saved folder
    const savedFolder = Settings.get('driveFolderName');
    if (savedFolder) {
      document.getElementById('selected-folder').textContent = `📁 ${savedFolder}`;
    }
  }

  // ===== Processing Pipeline =====

  async function startProcessing() {
    if (!Settings.isConfigured()) {
      alert('Please configure your Groq API key in Settings first');
      showSettings();
      return;
    }

    showStep(2);
    const log = document.getElementById('process-log');
    log.innerHTML = '';

    const logMessage = (msg, type = '') => {
      const entry = document.createElement('div');
      entry.className = `log-entry ${type}`;
      const time = new Date().toLocaleTimeString();
      entry.innerHTML = `<span class="timestamp">[${time}]</span> ${msg}`;
      log.appendChild(entry);
      log.scrollTop = log.scrollHeight;
    };

    const setStage = (name, status, progress = null) => {
      const stage = document.querySelector(`.pipeline-stage[data-stage="${name}"]`);
      if (!stage) return;

      stage.className = `pipeline-stage ${status}`;
      stage.querySelector('.stage-status').textContent =
        status === 'active' ? 'In Progress' :
        status === 'done' ? 'Complete' :
        status === 'error' ? 'Failed' : 'Waiting';

      if (progress !== null) {
        stage.querySelector('.stage-progress-bar').style.width = `${progress * 100}%`;
      }
    };

    try {
      // Stage 1: Upload to R2 (if using worker)
      setStage('uploading', 'active');
      logMessage('Starting upload...');

      const audioFiles = Upload.getAudioFiles();
      logMessage(`${audioFiles.length} audio file(s) to process`);

      // For direct Groq API calls, we skip R2 upload
      setStage('uploading', 'done', 1);
      logMessage('✅ Files ready for transcription');

      // Stage 2: Transcribe
      setStage('transcribing', 'active');
      logMessage('Starting transcription with Groq Whisper...');

      const transcripts = await Transcribe.transcribeAll(
        audioFiles,
        (fileIdx, progress, total) => {
          const overallProgress = (fileIdx + progress) / total;
          setStage('transcribing', 'active', overallProgress);
        },
        logMessage
      );

      const merged = Transcribe.mergeTranscripts(transcripts);
      transcriptResult = merged;
      setStage('transcribing', 'done', 1);
      logMessage(`✅ Transcription complete — ${merged.wordCount} words, ${Transcribe.formatDuration(merged.totalDuration)}`);

      // Stage 3: Summarize
      setStage('summarizing', 'active');
      logMessage(`Summarizing with ${effort} effort...`);

      // Read reference docs (extract text for context)
      const refDocs = await readRefDocs();

      summaryResult = await Summarize.summarize(
        merged.text,
        refDocs,
        effort,
        logMessage
      );

      setStage('summarizing', 'done', 1);

      // Stage 4: Export
      setStage('exporting', 'active');
      logMessage(`Exporting as ${outputFormat}...`);

      let exportResults = {};

      if (outputFormat !== 'markdown' && Drive.isConnected()) {
        try {
          exportResults = await Drive.exportToGDrive(
            'Transcription',
            merged.text,
            summaryResult,
            outputFormat,
            logMessage
          );
        } catch (err) {
          logMessage(`⚠️ Drive export failed: ${err.message}`, 'error');
          logMessage('Transcript and summary available below for manual copy');
        }
      } else if (outputFormat === 'gdoc' || outputFormat === 'both') {
        logMessage('⚠️ Google Drive not connected — showing results for manual copy');
      }

      setStage('exporting', 'done', 1);
      logMessage('🎉 All done!');

      // Show results
      showResults(merged, summaryResult, exportResults);

    } catch (error) {
      logMessage(`❌ Error: ${error.message}`, 'error');
      console.error(error);

      // Mark current stage as error
      document.querySelectorAll('.pipeline-stage.active').forEach(s => {
        s.className = 'pipeline-stage error';
        s.querySelector('.stage-status').textContent = 'Failed';
      });
    }
  }

  async function readRefDocs() {
    const refFiles = Upload.getRefFiles();
    const docs = [];

    for (const ref of refFiles) {
      if (ref.file.name.endsWith('.txt')) {
        const text = await ref.file.text();
        docs.push({ name: ref.file.name, text });
      } else if (ref.file.name.endsWith('.pdf')) {
        // Basic PDF text extraction would need a library
        // For now, just note that it's a PDF
        docs.push({ name: ref.file.name, text: '[PDF file — text extraction not available in browser]' });
      } else if (ref.file.name.endsWith('.docx')) {
        docs.push({ name: ref.file.name, text: '[DOCX file — text extraction not available in browser]' });
      }
    }

    return docs;
  }

  function showResults(merged, summary, exportLinks) {
    showStep(3);

    // Transcript preview
    const transcriptBody = document.querySelector('#transcript-preview .result-body');
    transcriptBody.textContent = merged.text;

    // Summary preview
    const summaryBody = document.querySelector('#summary-preview .result-body');
    summaryBody.innerHTML = markdownToHtml(summary);

    // Export links
    const exportBody = document.querySelector('#export-links .result-body');
    let linksHtml = '';

    if (exportLinks.gdoc) {
      linksHtml += `<p>📄 <a href="${exportLinks.gdoc.url}" target="_blank">Open Google Doc</a></p>`;
    }
    if (exportLinks.markdown) {
      linksHtml += `<p>📝 <a href="${exportLinks.markdown.url}" target="_blank">Open Markdown File</a></p>`;
    }

    if (!linksHtml) {
      linksHtml = `
        <p>Copy the transcript and summary above manually, or connect Google Drive in Settings.</p>
        <button class="btn btn-secondary" onclick="navigator.clipboard.writeText(document.querySelector('#transcript-preview .result-body').textContent)">📋 Copy Transcript</button>
        <button class="btn btn-secondary" style="margin-left:8px" onclick="navigator.clipboard.writeText(\`${summary.replace(/`/g, '\\`')}\`)">📋 Copy Summary</button>
      `;
    }

    exportBody.innerHTML = linksHtml;
  }

  function markdownToHtml(md) {
    return md
      .replace(/^### (.+)$/gm, '<h4>$1</h4>')
      .replace(/^## (.+)$/gm, '<h3>$1</h3>')
      .replace(/^# (.+)$/gm, '<h2>$1</h2>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/^- (.+)$/gm, '<li>$1</li>')
      .replace(/(<li>.*<\/li>)/s, '<ul>$1</ul>')
      .replace(/\n{2,}/g, '<br><br>')
      .replace(/\n/g, '<br>');
  }

  function resetApp() {
    currentStep = 0;
    transcriptResult = null;
    summaryResult = null;

    // Reset pipeline stages
    document.querySelectorAll('.pipeline-stage').forEach(stage => {
      stage.className = 'pipeline-stage';
      stage.querySelector('.stage-status').textContent = 'Waiting';
      stage.querySelector('.stage-progress-bar').style.width = '0%';
    });

    document.getElementById('process-log').innerHTML = '';
    showStep(0);
  }

  // Initialize on DOM ready
  document.addEventListener('DOMContentLoaded', init);

  return { init, showSettings };
})();
