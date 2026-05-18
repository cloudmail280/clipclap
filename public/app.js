// State
let videoData = null;
let currentJobId = null;
let pollInterval = null;
let viralityJobId = null;
let viralityPollInterval = null;
let viralitySuggestions = [];

// Fetch video info
async function fetchVideoInfo() {
  const url = document.getElementById('urlInput').value.trim();
  if (!url) return alert('Please paste a YouTube URL');

  const btn = document.getElementById('fetchBtn');
  const btnText = btn.querySelector('.btn-text');
  const btnLoader = btn.querySelector('.btn-loader');

  btnText.textContent = 'Loading...';
  btnLoader.classList.remove('hidden');
  btn.disabled = true;

  // Reset
  hide('videoSection');
  hide('resultSection');
  hide('progressSection');

  try {
    const res = await fetch('/api/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error);

    videoData = data;
    displayVideoInfo(data);
    show('videoSection');
  } catch (err) {
    alert('Error: ' + err.message);
  } finally {
    btnText.textContent = 'Analyze';
    btnLoader.classList.add('hidden');
    btn.disabled = false;
  }
}

// Display video info
function displayVideoInfo(data) {
  document.getElementById('videoThumb').src = data.thumbnail;
  document.getElementById('videoTitle').textContent = data.title;
  document.getElementById('videoDuration').textContent = formatDuration(data.duration);
  document.getElementById('videoChannel').textContent = data.channel || '';
  document.getElementById('videoViews').textContent = data.view_count
    ? `${(data.view_count / 1000000).toFixed(1)}M views`
    : '';

  // Set sliders
  const startSlider = document.getElementById('startSlider');
  const endSlider = document.getElementById('endSlider');
  startSlider.max = data.duration;
  endSlider.max = data.duration;
  startSlider.value = 0;
  endSlider.value = Math.min(data.duration, 60);

  // Set time inputs
  setTimeInputs(0, Math.min(data.duration, 60));
  updateSliderUI();

  // Add event listeners
  startSlider.oninput = () => {
    if (parseInt(startSlider.value) >= parseInt(endSlider.value)) {
      startSlider.value = parseInt(endSlider.value) - 1;
    }
    syncInputsFromSliders();
    updateSliderUI();
  };

  endSlider.oninput = () => {
    if (parseInt(endSlider.value) <= parseInt(startSlider.value)) {
      endSlider.value = parseInt(startSlider.value) + 1;
    }
    syncInputsFromSliders();
    updateSliderUI();
  };

  // Set clip title suggestion
  document.getElementById('clipTitle').value = data.title.substring(0, 40);
}

// Create clip
async function createClip() {
  if (!videoData) return;

  const url = document.getElementById('urlInput').value.trim();
  const start = getStartTime();
  const end = getEndTime();
  const title = document.getElementById('clipTitle').value || 'clip';

  if (end - start <= 0) return alert('End time must be after start time');
  if (end - start > 600) return alert('Maximum clip duration is 10 minutes');

  const btn = document.getElementById('clipBtn');
  btn.disabled = true;
  btn.innerHTML = '<span>Processing...</span>';

  hide('resultSection');
  show('progressSection');

  try {
    const res = await fetch('/api/clip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, start, end, title })
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error);

    currentJobId = data.jobId;
    pollProgress();
  } catch (err) {
    alert('Error: ' + err.message);
    hide('progressSection');
    btn.disabled = false;
    btn.innerHTML = '<span>&#9986; Create Clip</span>';
  }
}

// Poll progress
function pollProgress() {
  if (pollInterval) clearInterval(pollInterval);

  pollInterval = setInterval(async () => {
    try {
      const res = await fetch(`/api/status/${currentJobId}`);
      const data = await res.json();

      updateProgress(data);

      if (data.status === 'done') {
        clearInterval(pollInterval);
        showResult(data);
      } else if (data.status === 'error') {
        clearInterval(pollInterval);
        alert('Clip failed: ' + (data.error || 'Unknown error'));
        hide('progressSection');
        resetClipBtn();
      }
    } catch (err) {
      clearInterval(pollInterval);
    }
  }, 1000);
}

// Update progress UI
function updateProgress(data) {
  const statusMap = {
    downloading: 'Downloading video...',
    processing: 'Processing clip with FFmpeg...',
    done: 'Complete!',
    error: 'Error'
  };

  document.getElementById('progressStatus').textContent = statusMap[data.status] || data.status;
  document.getElementById('progressPercent').textContent = Math.round(data.progress) + '%';
  document.getElementById('progressFill').style.width = data.progress + '%';
  document.getElementById('progressDetail').textContent =
    data.status === 'downloading'
      ? 'Fetching video segments from YouTube...'
      : data.status === 'processing'
      ? 'Encoding clip for web playback...'
      : '';
}

// Show result
function showResult(data) {
  hide('progressSection');
  show('resultSection');

  const video = document.getElementById('resultVideo');
  video.src = data.downloadUrl;

  const downloadLink = document.getElementById('downloadLink');
  downloadLink.href = data.downloadUrl;

  resetClipBtn();
  loadClips();
}

// Load clips library
async function loadClips() {
  try {
    const res = await fetch('/api/clips');
    const clips = await res.json();
    renderClips(clips);
  } catch (err) { /* ignore */ }
}

// Render clips list
function renderClips(clips) {
  const container = document.getElementById('clipsList');

  if (!clips.length) {
    container.innerHTML = '<p class="empty-state">No clips yet. Create your first one above!</p>';
    return;
  }

  container.innerHTML = clips.map(clip => `
    <div class="clip-item">
      <div class="clip-item-info">
        <div class="clip-item-name">${clip.filename}</div>
        <div class="clip-item-meta">${formatFileSize(clip.size)} &middot; ${new Date(clip.created).toLocaleString()}</div>
      </div>
      <div class="clip-item-actions">
        <a href="${clip.url}" download>Download</a>
        <button onclick="deleteClip('${clip.filename}')">Delete</button>
      </div>
    </div>
  `).join('');
}

// Delete clip
async function deleteClip(filename) {
  if (!confirm('Delete this clip?')) return;
  try {
    await fetch(`/api/clips/${filename}`, { method: 'DELETE' });
    loadClips();
  } catch (err) { /* ignore */ }
}

// Helpers
function getStartTime() {
  const min = parseInt(document.getElementById('startMin').value) || 0;
  const sec = parseInt(document.getElementById('startSec').value) || 0;
  return min * 60 + sec;
}

function getEndTime() {
  const min = parseInt(document.getElementById('endMin').value) || 0;
  const sec = parseInt(document.getElementById('endSec').value) || 0;
  return min * 60 + sec;
}

function setTimeInputs(start, end) {
  document.getElementById('startMin').value = Math.floor(start / 60);
  document.getElementById('startSec').value = Math.floor(start % 60);
  document.getElementById('endMin').value = Math.floor(end / 60);
  document.getElementById('endSec').value = Math.floor(end % 60);
}

function syncInputsFromSliders() {
  const start = parseInt(document.getElementById('startSlider').value);
  const end = parseInt(document.getElementById('endSlider').value);
  setTimeInputs(start, end);
}

function updateSliderUI() {
  const start = parseInt(document.getElementById('startSlider').value);
  const end = parseInt(document.getElementById('endSlider').value);
  const max = parseInt(document.getElementById('endSlider').max) || 100;

  const fill = document.getElementById('rangeFill');
  fill.style.left = (start / max * 100) + '%';
  fill.style.width = ((end - start) / max * 100) + '%';

  document.getElementById('startTimeLabel').textContent = formatDuration(start);
  document.getElementById('endTimeLabel').textContent = formatDuration(end);
  document.getElementById('clipDurationLabel').textContent = `Duration: ${formatDuration(end - start)}`;
}

function formatDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

function resetClipBtn() {
  const btn = document.getElementById('clipBtn');
  btn.disabled = false;
  btn.innerHTML = '<span>&#9986; Create Clip</span>';
}

function show(id) { document.getElementById(id).classList.remove('hidden'); }
function hide(id) { document.getElementById(id).classList.add('hidden'); }

// Sync time inputs with sliders on manual input
['startMin', 'startSec', 'endMin', 'endSec'].forEach(id => {
  document.getElementById(id).addEventListener('change', () => {
    const start = getStartTime();
    const end = getEndTime();
    document.getElementById('startSlider').value = start;
    document.getElementById('endSlider').value = end;
    updateSliderUI();
  });
});

// Enter key to fetch
document.getElementById('urlInput').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') fetchVideoInfo();
});

// Load clips on page load
loadClips();

// ===== VIRALITY DETECTION =====

async function startViralityAnalysis() {
  if (!videoData) return;

  const url = document.getElementById('urlInput').value.trim();
  const btn = document.getElementById('viralityBtn');
  const btnText = btn.querySelector('.virality-btn-text');
  const btnLoader = btn.querySelector('.btn-loader');

  btn.disabled = true;
  btnText.textContent = 'Analyzing...';
  btnLoader.classList.remove('hidden');

  hide('viralityResults');
  show('viralityProgress');
  document.getElementById('viralityProgressFill').style.width = '10%';
  document.getElementById('viralityProgressText').textContent = 'Starting AI analysis...';

  try {
    const res = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    viralityJobId = data.jobId;
    pollViralityProgress();
  } catch (err) {
    alert('Analysis error: ' + err.message);
    resetViralityBtn();
    hide('viralityProgress');
  }
}

function pollViralityProgress() {
  if (viralityPollInterval) clearInterval(viralityPollInterval);

  let fakeProgress = 10;
  const steps = [
    { at: 20, text: 'Fetching transcript & subtitles...' },
    { at: 35, text: 'Analyzing keywords & patterns...' },
    { at: 50, text: 'Downloading audio for energy analysis...' },
    { at: 65, text: 'Detecting volume peaks...' },
    { at: 80, text: 'Checking most-replayed heatmap...' },
    { at: 90, text: 'Combining signals & ranking...' }
  ];

  viralityPollInterval = setInterval(async () => {
    try {
      const res = await fetch(`/api/analyze/${viralityJobId}`);
      const data = await res.json();

      if (data.status === 'done') {
        clearInterval(viralityPollInterval);
        document.getElementById('viralityProgressFill').style.width = '100%';
        document.getElementById('viralityProgressText').textContent = 'Analysis complete!';
        setTimeout(() => {
          hide('viralityProgress');
          displayViralityResults(data.result);
          resetViralityBtn();
        }, 500);
      } else if (data.status === 'error') {
        clearInterval(viralityPollInterval);
        alert('Analysis failed: ' + (data.error || 'Unknown error'));
        hide('viralityProgress');
        resetViralityBtn();
      } else {
        // Simulate progress since analysis is in one go
        fakeProgress = Math.min(fakeProgress + 3, 95);
        document.getElementById('viralityProgressFill').style.width = fakeProgress + '%';
        const step = steps.filter(s => s.at <= fakeProgress).pop();
        if (step) {
          document.getElementById('viralityProgressText').textContent = step.text;
        }
      }
    } catch (err) {
      clearInterval(viralityPollInterval);
    }
  }, 1500);
}

function displayViralityResults(result) {
  show('viralityResults');
  viralitySuggestions = result.suggestions || [];

  // Stats
  const statsEl = document.getElementById('viralityStats');
  statsEl.innerHTML = `
    <div class="stat-badge"><span class="stat-icon">&#128221;</span> Transcript: <span class="stat-value">${result.analysis.transcriptSignals}</span></div>
    <div class="stat-badge"><span class="stat-icon">&#127911;</span> Audio Peaks: <span class="stat-value">${result.analysis.audioPeaks}</span></div>
    <div class="stat-badge"><span class="stat-icon">&#128293;</span> Heatmap: <span class="stat-value">${result.analysis.heatmapPeaks}</span></div>
    <div class="stat-badge"><span class="stat-icon">&#127942;</span> Viral Moments: <span class="stat-value">${viralitySuggestions.length}</span></div>
  `;

  // Heatmap visualization
  const heatmapEl = document.getElementById('viralityHeatmap');
  if (viralitySuggestions.length > 0 && result.videoDuration > 0) {
    const duration = result.videoDuration;
    const segments = viralitySuggestions.map(s => {
      const left = (s.start / duration * 100).toFixed(2);
      const width = Math.max(((s.end - s.start) / duration * 100), 1).toFixed(2);
      return `<div class="heatmap-segment level-${s.viralityLevel.level}" 
                   style="left:${left}%;width:${width}%" 
                   title="${s.viralityLevel.emoji} ${formatDuration(s.start)}-${formatDuration(s.end)} (Score: ${s.score})"
                   onclick="useSuggestion(${s.start}, ${s.end})"></div>`;
    }).join('');

    heatmapEl.innerHTML = `
      <p class="heatmap-label">Virality Heatmap</p>
      <div class="heatmap-bar">${segments}</div>
      <div class="heatmap-times">
        <span>0:00</span>
        <span>${formatDuration(duration / 4)}</span>
        <span>${formatDuration(duration / 2)}</span>
        <span>${formatDuration(duration * 3 / 4)}</span>
        <span>${formatDuration(duration)}</span>
      </div>
    `;
  } else {
    heatmapEl.innerHTML = '';
  }

  // Suggestions list
  const suggestionsEl = document.getElementById('viralitySuggestions');
  if (viralitySuggestions.length === 0) {
    suggestionsEl.innerHTML = '<p class="empty-state">No strong viral signals detected. Try a video with more dynamic content.</p>';
    return;
  }

  suggestionsEl.innerHTML = viralitySuggestions.map(s => `
    <div class="viral-suggestion fire-${s.viralityLevel.level}" onclick="useSuggestion(${s.start}, ${s.end})">
      <div class="suggestion-top">
        <div class="suggestion-rank">
          <span class="rank-number">${s.rank}</span>
          <span class="rank-emoji">${s.viralityLevel.emoji}</span>
        </div>
        <span class="suggestion-level level-${s.viralityLevel.level}">${s.viralityLevel.label} &middot; ${s.score}</span>
      </div>
      <div class="suggestion-time">${formatDuration(s.start)} &rarr; ${formatDuration(s.end)} (${s.duration}s)</div>
      <div class="suggestion-reasons">
        ${s.reasons.map(r => `<span class="reason-tag">${r}</span>`).join('')}
      </div>
      <div class="suggestion-signals">
        ${s.signals.map(sig => `<span class="signal-badge ${sig}">${sig}</span>`).join('')}
      </div>
      ${s.text ? `<p class="suggestion-text">"${s.text}..."</p>` : ''}
      <div class="suggestion-actions">
        <button class="use-suggestion-btn" onclick="event.stopPropagation(); useSuggestion(${s.start}, ${s.end})">&#127919; Use Range</button>
        <button class="clip-suggestion-btn" onclick="event.stopPropagation(); quickClip(${s.start}, ${s.end}, '${s.viralityLevel.label}_moment_${s.rank}')">&#9986; Quick Clip</button>
      </div>
    </div>
  `).join('');
}

function useSuggestion(start, end) {
  // Set sliders and inputs to the suggestion range
  const startSlider = document.getElementById('startSlider');
  const endSlider = document.getElementById('endSlider');
  startSlider.value = start;
  endSlider.value = end;
  setTimeInputs(start, end);
  updateSliderUI();

  // Scroll to clip controls
  document.querySelector('.clip-controls').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function quickClip(start, end, title) {
  const url = document.getElementById('urlInput').value.trim();
  if (!url) return;

  document.getElementById('clipTitle').value = title;
  document.getElementById('startSlider').value = start;
  document.getElementById('endSlider').value = end;
  setTimeInputs(start, end);
  updateSliderUI();

  // Trigger clip creation
  createClip();
}

function resetViralityBtn() {
  const btn = document.getElementById('viralityBtn');
  const btnText = btn.querySelector('.virality-btn-text');
  const btnLoader = btn.querySelector('.btn-loader');
  btn.disabled = false;
  btnText.textContent = 'Detect Viral Moments';
  btnLoader.classList.add('hidden');
}
