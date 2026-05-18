const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const { analyzeVirality } = require('./lib/virality');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/clips', express.static(path.join(__dirname, 'clips')));

// Ensure directories exist
['clips', 'temp'].forEach(dir => {
  const dirPath = path.join(__dirname, dir);
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
});

// Store active jobs
const jobs = new Map();
const analysisJobs = new Map();

// Virality Analysis - Start analysis job
app.post('/api/analyze', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL is required' });

  const jobId = uuidv4();
  analysisJobs.set(jobId, { status: 'analyzing', progress: 0, step: 'Starting...' });
  res.json({ jobId, message: 'Analysis started' });

  // Run analysis in background
  (async () => {
    try {
      analysisJobs.set(jobId, { status: 'analyzing', progress: 10, step: 'Fetching transcript...' });

      const result = await analyzeVirality(url, { maxSuggestions: 8, minScore: 2 });

      analysisJobs.set(jobId, {
        status: 'done',
        progress: 100,
        step: 'Complete',
        result
      });
    } catch (err) {
      console.error('Analysis error:', err.message);
      analysisJobs.set(jobId, {
        status: 'error',
        progress: 0,
        step: 'Failed',
        error: err.message
      });
    }
  })();
});

// Virality Analysis - Check status
app.get('/api/analyze/:jobId', (req, res) => {
  const job = analysisJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Analysis job not found' });
  res.json(job);
});

// Get video info
app.post('/api/info', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL is required' });

  try {
    const result = execSync(
      `yt-dlp --dump-json --no-download "${url}"`,
      { encoding: 'utf-8', timeout: 30000 }
    );
    const info = JSON.parse(result);
    res.json({
      id: info.id,
      title: info.title,
      duration: info.duration,
      thumbnail: info.thumbnail,
      description: info.description?.substring(0, 500),
      channel: info.channel,
      view_count: info.view_count,
      upload_date: info.upload_date,
      formats: info.formats
        ?.filter(f => f.vcodec !== 'none' && f.acodec !== 'none')
        .map(f => ({
          format_id: f.format_id,
          ext: f.ext,
          resolution: f.resolution || `${f.width}x${f.height}`,
          filesize: f.filesize,
          quality: f.quality
        }))
        .slice(-5) // top 5 quality options
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to get video info. Check the URL.' });
  }
});

// Create a clip
app.post('/api/clip', async (req, res) => {
  const { url, start, end, title } = req.body;

  if (!url || start === undefined || end === undefined) {
    return res.status(400).json({ error: 'URL, start, and end time are required' });
  }

  const duration = end - start;
  if (duration <= 0 || duration > 600) {
    return res.status(400).json({ error: 'Clip duration must be between 1 second and 10 minutes' });
  }

  const jobId = uuidv4();
  const sanitizedTitle = (title || 'clip').replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 50);
  const outputFilename = `${sanitizedTitle}_${jobId.substring(0, 8)}.mp4`;
  const outputPath = path.join(__dirname, 'clips', outputFilename);
  const tempPath = path.join(__dirname, 'temp', `${jobId}.mp4`);

  jobs.set(jobId, { status: 'downloading', progress: 0, filename: outputFilename });
  res.json({ jobId, message: 'Clip job started' });

  try {
    // Step 1: Download the relevant portion using yt-dlp
    jobs.set(jobId, { ...jobs.get(jobId), status: 'downloading', progress: 10 });

    const downloadArgs = [
      '--no-playlist',
      '--download-sections', `*${formatTime(start)}-${formatTime(end)}`,
      '--force-keyframes-at-cuts',
      '-f', 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best',
      '--merge-output-format', 'mp4',
      '-o', tempPath,
      url
    ];

    await runCommand('yt-dlp', downloadArgs, jobId);

    // Step 2: Re-encode for clean cuts and web compatibility
    jobs.set(jobId, { ...jobs.get(jobId), status: 'processing', progress: 60 });

    const ffmpegArgs = [
      '-i', tempPath,
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '23',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      '-y',
      outputPath
    ];

    await runCommand('ffmpeg', ffmpegArgs, jobId);

    // Cleanup temp file
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);

    jobs.set(jobId, {
      ...jobs.get(jobId),
      status: 'done',
      progress: 100,
      downloadUrl: `/clips/${outputFilename}`
    });
  } catch (err) {
    console.error('Clip error:', err.message);
    jobs.set(jobId, { ...jobs.get(jobId), status: 'error', error: err.message });
    // Cleanup
    [tempPath, outputPath].forEach(f => {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    });
  }
});

// Check job status
app.get('/api/status/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  res.json(job);
});

// List all clips
app.get('/api/clips', (req, res) => {
  const clipsDir = path.join(__dirname, 'clips');
  if (!fs.existsSync(clipsDir)) return res.json([]);

  const files = fs.readdirSync(clipsDir)
    .filter(f => f.endsWith('.mp4'))
    .map(f => {
      const stats = fs.statSync(path.join(clipsDir, f));
      return {
        filename: f,
        size: stats.size,
        created: stats.birthtime,
        url: `/clips/${f}`
      };
    })
    .sort((a, b) => new Date(b.created) - new Date(a.created));

  res.json(files);
});

// Delete a clip
app.delete('/api/clips/:filename', (req, res) => {
  const filepath = path.join(__dirname, 'clips', req.params.filename);
  if (fs.existsSync(filepath)) {
    fs.unlinkSync(filepath);
    res.json({ success: true });
  } else {
    res.status(404).json({ error: 'File not found' });
  }
});

// Helper: format seconds to HH:MM:SS
function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

// Helper: run a command as promise
function runCommand(cmd, args, jobId) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args);
    let stderr = '';

    proc.stderr.on('data', (data) => {
      stderr += data.toString();
      // Update progress based on output
      const job = jobs.get(jobId);
      if (job && job.status === 'downloading') {
        const match = data.toString().match(/(\d+\.?\d*)%/);
        if (match) {
          const dlProgress = parseFloat(match[1]);
          jobs.set(jobId, { ...job, progress: Math.min(10 + dlProgress * 0.5, 55) });
        }
      }
    });

    proc.stdout.on('data', (data) => {
      const job = jobs.get(jobId);
      if (job && job.status === 'downloading') {
        const match = data.toString().match(/(\d+\.?\d*)%/);
        if (match) {
          const dlProgress = parseFloat(match[1]);
          jobs.set(jobId, { ...job, progress: Math.min(10 + dlProgress * 0.5, 55) });
        }
      }
    });

    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(-500)}`));
    });

    proc.on('error', (err) => reject(err));
  });
}

app.listen(PORT, () => {
  console.log(`ClipClap server running at http://localhost:${PORT}`);
});
