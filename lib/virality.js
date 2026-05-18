/**
 * ClipClap - Smart Virality Detection Engine
 * 
 * Combines multiple signals to detect viral moments:
 * 1. Transcript Analysis - hooks, punchlines, emotional keywords
 * 2. Audio Energy - volume peaks, sudden changes
 * 3. Engagement Scoring - combines all signals into ranked suggestions
 */

const { execSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

// Viral keyword categories with weights
const VIRAL_KEYWORDS = {
  shock: { words: ['omg', 'what', 'no way', 'insane', 'crazy', 'unbelievable', 'impossible', 'shocking', 'wow', 'holy'], weight: 3 },
  humor: { words: ['lol', 'funny', 'hilarious', 'laugh', 'joke', 'haha', 'lmao', 'dead', 'bruh', 'bro'], weight: 2.5 },
  emotion: { words: ['love', 'hate', 'cry', 'tears', 'beautiful', 'amazing', 'incredible', 'heartbreaking', 'emotional'], weight: 2 },
  controversy: { words: ['wrong', 'disagree', 'actually', 'unpopular', 'hot take', 'controversial', 'truth', 'exposed', 'cancelled'], weight: 2.5 },
  hook: { words: ['secret', 'trick', 'hack', 'nobody knows', 'must see', 'watch this', 'wait for it', 'you won\'t believe', 'here\'s why', 'the reason'], weight: 3 },
  action: { words: ['fight', 'explosion', 'crash', 'fall', 'jump', 'run', 'scream', 'hit', 'punch', 'slam'], weight: 2 },
  curiosity: { words: ['but then', 'suddenly', 'plot twist', 'turns out', 'however', 'unexpected', 'reveal', 'surprise'], weight: 2.5 }
};

// Sentence pattern scores (regex patterns that indicate viral potential)
const VIRAL_PATTERNS = [
  { pattern: /\?{2,}/, score: 2, label: 'multiple questions' },
  { pattern: /!{2,}/, score: 2.5, label: 'exclamation emphasis' },
  { pattern: /\.{3,}/, score: 1.5, label: 'suspense' },
  { pattern: /^(so|ok|wait|listen|look)\b/i, score: 2, label: 'attention hook' },
  { pattern: /\b(never|always|every|no one|everyone)\b/i, score: 1.5, label: 'absolute statement' },
  { pattern: /\b(best|worst|first|last|only|most)\b/i, score: 1.5, label: 'superlative' },
  { pattern: /\b(vs|versus|or)\b/i, score: 1, label: 'comparison/debate' }
];

/**
 * Get YouTube transcript/subtitles
 */
function getTranscript(url) {
  try {
    const tempDir = path.join(__dirname, '..', 'temp');
    const subFile = path.join(tempDir, `sub_${Date.now()}`);
    
    // Try auto-generated subtitles first, then manual
    execSync(
      `yt-dlp --write-auto-sub --sub-lang "en.*" --sub-format json3 --skip-download -o "${subFile}" "${url}" 2>/dev/null || yt-dlp --write-sub --sub-lang "en.*" --sub-format json3 --skip-download -o "${subFile}" "${url}" 2>/dev/null || yt-dlp --write-auto-sub --sub-format json3 --skip-download -o "${subFile}" "${url}" 2>/dev/null`,
      { encoding: 'utf-8', timeout: 30000 }
    );

    // Find the subtitle file
    const files = fs.readdirSync(tempDir).filter(f => f.startsWith(path.basename(subFile)) && f.endsWith('.json3'));
    if (files.length === 0) return null;

    const content = JSON.parse(fs.readFileSync(path.join(tempDir, files[0]), 'utf-8'));
    
    // Cleanup
    files.forEach(f => fs.unlinkSync(path.join(tempDir, f)));

    // Parse json3 format into segments
    if (content.events) {
      return content.events
        .filter(e => e.segs && e.tStartMs !== undefined)
        .map(e => ({
          start: e.tStartMs / 1000,
          duration: (e.dDurationMs || 2000) / 1000,
          text: e.segs.map(s => s.utf8 || '').join('').trim()
        }))
        .filter(s => s.text.length > 0);
    }
    return null;
  } catch (err) {
    console.error('Transcript fetch error:', err.message);
    return null;
  }
}

/**
 * Analyze transcript for viral moments
 */
function analyzeTranscript(segments) {
  if (!segments || segments.length === 0) return [];

  const scores = [];
  const windowSize = 5; // Analyze 5 segments at a time

  for (let i = 0; i < segments.length; i++) {
    // Combine a window of segments for context
    const window = segments.slice(i, i + windowSize);
    const combinedText = window.map(s => s.text).join(' ').toLowerCase();
    const startTime = window[0].start;
    const endTime = window[window.length - 1].start + window[window.length - 1].duration;

    let score = 0;
    const reasons = [];

    // Check viral keywords
    for (const [category, { words, weight }] of Object.entries(VIRAL_KEYWORDS)) {
      const matches = words.filter(w => combinedText.includes(w));
      if (matches.length > 0) {
        const categoryScore = matches.length * weight;
        score += categoryScore;
        reasons.push(`${category}: "${matches.slice(0, 2).join(', ')}"`);
      }
    }

    // Check patterns
    for (const { pattern, score: patScore, label } of VIRAL_PATTERNS) {
      if (pattern.test(combinedText)) {
        score += patScore;
        reasons.push(label);
      }
    }

    // Sentence length variety (short punchy sentences score higher)
    const sentences = combinedText.split(/[.!?]+/).filter(s => s.trim().length > 0);
    const avgLen = sentences.reduce((a, s) => a + s.length, 0) / (sentences.length || 1);
    if (avgLen < 40) {
      score += 1.5; // Short, punchy sentences
      reasons.push('punchy delivery');
    }

    // Word density (more words per second = energetic delivery)
    const duration = endTime - startTime;
    const wordCount = combinedText.split(/\s+/).length;
    const wps = wordCount / (duration || 1);
    if (wps > 4) {
      score += 1.5;
      reasons.push('fast-paced');
    }

    if (score > 2) {
      scores.push({
        start: Math.max(0, startTime - 2),
        end: Math.min(endTime + 3),
        score,
        reasons,
        type: 'transcript',
        text: window.map(s => s.text).join(' ').substring(0, 100)
      });
    }
  }

  return scores;
}

/**
 * Analyze audio energy using FFmpeg
 * Detects volume peaks which correlate with exciting moments
 */
function analyzeAudioEnergy(url, videoDuration) {
  return new Promise((resolve) => {
    try {
      const tempDir = path.join(__dirname, '..', 'temp');
      const audioFile = path.join(tempDir, `audio_${Date.now()}.wav`);

      // Download audio only (low quality for speed)
      execSync(
        `yt-dlp -x --audio-format wav --audio-quality 5 -o "${audioFile}" "${url}"`,
        { encoding: 'utf-8', timeout: 90000 }
      );

      if (!fs.existsSync(audioFile)) {
        resolve([]);
        return;
      }

      // Use FFmpeg to get volume levels per second
      const result = execSync(
        `ffmpeg -i "${audioFile}" -af "astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-" -f null /dev/null 2>/dev/null`,
        { encoding: 'utf-8', timeout: 120000, maxBuffer: 50 * 1024 * 1024 }
      );

      // Cleanup
      if (fs.existsSync(audioFile)) fs.unlinkSync(audioFile);

      // Parse volume data
      const lines = result.split('\n');
      const volumes = [];
      let currentTime = 0;

      for (const line of lines) {
        const timeMatch = line.match(/pts_time:(\d+\.?\d*)/);
        const rmsMatch = line.match(/RMS_level=(-?\d+\.?\d*)/);

        if (timeMatch) currentTime = parseFloat(timeMatch[1]);
        if (rmsMatch) {
          const rms = parseFloat(rmsMatch[1]);
          if (!isNaN(rms) && rms > -100) {
            volumes.push({ time: currentTime, level: rms });
          }
        }
      }

      if (volumes.length === 0) {
        resolve([]);
        return;
      }

      // Calculate average and find peaks
      const avgLevel = volumes.reduce((a, v) => a + v.level, 0) / volumes.length;
      const stdDev = Math.sqrt(volumes.reduce((a, v) => a + Math.pow(v.level - avgLevel, 2), 0) / volumes.length);
      const threshold = avgLevel + stdDev * 1.2;

      // Find sustained peaks (not just single-frame spikes)
      const peaks = [];
      let peakStart = null;
      let peakMax = -100;

      for (let i = 0; i < volumes.length; i++) {
        if (volumes[i].level > threshold) {
          if (peakStart === null) peakStart = volumes[i].time;
          peakMax = Math.max(peakMax, volumes[i].level);
        } else if (peakStart !== null) {
          const peakDuration = volumes[i].time - peakStart;
          if (peakDuration >= 2) { // At least 2 seconds of elevated volume
            const intensity = (peakMax - avgLevel) / stdDev;
            peaks.push({
              start: Math.max(0, peakStart - 3),
              end: Math.min(volumes[i].time + 2, videoDuration || 99999),
              score: Math.min(intensity * 2, 10),
              reasons: [`audio peak (${intensity.toFixed(1)}σ above avg)`],
              type: 'audio',
              level: peakMax
            });
          }
          peakStart = null;
          peakMax = -100;
        }
      }

      resolve(peaks);
    } catch (err) {
      console.error('Audio analysis error:', err.message);
      resolve([]);
    }
  });
}

/**
 * Get YouTube "most replayed" data via heatmap
 * yt-dlp can sometimes provide heatmap data
 */
function getMostReplayedData(url) {
  try {
    const result = execSync(
      `yt-dlp --dump-json --no-download "${url}"`,
      { encoding: 'utf-8', timeout: 30000 }
    );
    const info = JSON.parse(result);

    // Check for heatmap data
    if (info.heatmap && Array.isArray(info.heatmap)) {
      const avgValue = info.heatmap.reduce((a, h) => a + h.value, 0) / info.heatmap.length;
      
      // Find segments above average (most replayed)
      const peaks = [];
      let peakStart = null;
      let peakMaxValue = 0;

      for (const point of info.heatmap) {
        if (point.value > avgValue * 1.5) {
          if (peakStart === null) peakStart = point.start_time;
          peakMaxValue = Math.max(peakMaxValue, point.value);
        } else if (peakStart !== null) {
          peaks.push({
            start: Math.max(0, peakStart - 2),
            end: point.start_time + 2,
            score: (peakMaxValue / avgValue) * 3,
            reasons: [`most replayed (${((peakMaxValue / avgValue) * 100).toFixed(0)}% above avg)`],
            type: 'heatmap',
            intensity: peakMaxValue
          });
          peakStart = null;
          peakMaxValue = 0;
        }
      }

      return peaks;
    }

    return [];
  } catch (err) {
    console.error('Heatmap fetch error:', err.message);
    return [];
  }
}

/**
 * Merge overlapping segments and combine scores
 */
function mergeSegments(segments) {
  if (segments.length === 0) return [];

  // Sort by start time
  segments.sort((a, b) => a.start - b.start);

  const merged = [];
  let current = { ...segments[0], reasons: [...segments[0].reasons], types: [segments[0].type] };

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];

    // Check if overlapping or very close (within 5 seconds)
    if (seg.start <= current.end + 5) {
      // Merge
      current.end = Math.max(current.end, seg.end);
      current.score += seg.score * 0.7; // Diminishing returns for stacking
      current.reasons = [...new Set([...current.reasons, ...seg.reasons])];
      if (!current.types.includes(seg.type)) {
        current.types.push(seg.type);
        current.score *= 1.3; // Bonus for multi-signal confirmation
      }
    } else {
      merged.push(current);
      current = { ...seg, reasons: [...seg.reasons], types: [seg.type] };
    }
  }
  merged.push(current);

  return merged;
}

/**
 * Main virality analysis function
 * Returns ranked viral moments with scores and explanations
 */
async function analyzeVirality(url, options = {}) {
  const { maxSuggestions = 5, minScore = 3 } = options;

  console.log('[Virality] Starting analysis...');
  const results = { transcript: [], audio: [], heatmap: [], combined: [] };

  // Step 1: Get video duration
  let videoDuration = 0;
  try {
    const info = execSync(`yt-dlp --dump-json --no-download "${url}"`, { encoding: 'utf-8', timeout: 30000 });
    videoDuration = JSON.parse(info).duration || 0;
  } catch (e) {}

  // Step 2: Transcript analysis
  console.log('[Virality] Analyzing transcript...');
  const transcript = getTranscript(url);
  if (transcript) {
    results.transcript = analyzeTranscript(transcript);
    console.log(`[Virality] Found ${results.transcript.length} transcript signals`);
  }

  // Step 3: Audio energy analysis
  console.log('[Virality] Analyzing audio energy...');
  results.audio = await analyzeAudioEnergy(url, videoDuration);
  console.log(`[Virality] Found ${results.audio.length} audio peaks`);

  // Step 4: Most replayed heatmap
  console.log('[Virality] Checking most-replayed data...');
  results.heatmap = getMostReplayedData(url);
  console.log(`[Virality] Found ${results.heatmap.length} heatmap peaks`);

  // Step 5: Combine all signals
  const allSegments = [...results.transcript, ...results.audio, ...results.heatmap];
  const merged = mergeSegments(allSegments);

  // Step 6: Score and rank
  const ranked = merged
    .filter(s => s.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSuggestions)
    .map((s, i) => ({
      rank: i + 1,
      start: Math.round(s.start),
      end: Math.round(Math.min(s.end, s.start + 60)), // Max 60 seconds per suggestion
      duration: Math.round(Math.min(s.end, s.start + 60) - s.start),
      score: Math.round(s.score * 10) / 10,
      viralityLevel: getViralityLevel(s.score),
      reasons: s.reasons.slice(0, 5),
      signals: s.types || [s.type],
      text: s.text || null
    }));

  return {
    url,
    videoDuration,
    totalSignals: allSegments.length,
    suggestions: ranked,
    analysis: {
      transcriptSignals: results.transcript.length,
      audioPeaks: results.audio.length,
      heatmapPeaks: results.heatmap.length
    }
  };
}

function getViralityLevel(score) {
  if (score >= 15) return { label: 'FIRE', emoji: '🔥🔥🔥', level: 5 };
  if (score >= 10) return { label: 'HOT', emoji: '🔥🔥', level: 4 };
  if (score >= 7) return { label: 'TRENDING', emoji: '🔥', level: 3 };
  if (score >= 5) return { label: 'POTENTIAL', emoji: '📈', level: 2 };
  return { label: 'MILD', emoji: '✨', level: 1 };
}

module.exports = { analyzeVirality };
