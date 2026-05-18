# ClipClap - YouTube Clipper

Smart YouTube video clipper. Paste a URL, set your range, and get a perfect clip.

## Features

- **Video Analysis** - Paste any YouTube URL and get video info instantly
- **Visual Range Selector** - Dual slider + manual time input for precise clip control
- **Smart Processing** - Downloads only the needed section, re-encodes for web playback
- **Progress Tracking** - Real-time progress updates during clip creation
- **Clips Library** - View, play, download, and manage all your clips
- **Modern UI** - Dark theme with smooth animations

## Tech Stack

- **Backend**: Node.js + Express
- **Video Download**: yt-dlp
- **Video Processing**: FFmpeg
- **Frontend**: Vanilla HTML/CSS/JS (no frameworks needed)

## Prerequisites

- Node.js 18+
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) installed and in PATH
- [FFmpeg](https://ffmpeg.org/) installed and in PATH

## Setup

```bash
# Install dependencies
npm install

# Start the server
npm start
```

Then open http://localhost:3000 in your browser.

## Usage

1. Paste a YouTube URL and click **Analyze**
2. Use the range slider or manual time inputs to set start/end times
3. Optionally give your clip a title
4. Click **Create Clip** and wait for processing
5. Preview and download your clip

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/info` | Get video metadata |
| POST | `/api/clip` | Create a new clip |
| GET | `/api/status/:jobId` | Check clip job progress |
| GET | `/api/clips` | List all saved clips |
| DELETE | `/api/clips/:filename` | Delete a clip |

## Limits

- Maximum clip duration: 10 minutes
- Supports any YouTube video accessible via yt-dlp
