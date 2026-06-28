
const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

function valid(url) {
  return /youtube\.com|youtu\.be/.test(url || '');
}

function clean(name) {
  return (name || 'audio')
    .replace(/[^a-zA-Z0-9_\-. ]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80);
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/api/stream', (req, res) => {
  try {
    const url = req.query.url;
    const title = clean(req.query.title);

    if (!valid(url)) {
      return res.status(400).json({ error: 'Invalid URL' });
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytmp3-'));
    const outputTemplate = path.join(tmpDir, '%(title)s.%(ext)s');

    // Step 1: Check video duration before conversion
    const durationCheckArgs = [
      '--cookies', 'cookies.txt',
      '--get-duration',
      '--no-playlist',
      url
    ];

    const checkProcess = spawn('yt-dlp', durationCheckArgs);
    let durationStr = '';
    
    checkProcess.stdout.on('data', (data) => {
      durationStr += data.toString();
    });

    checkProcess.on('close', (code) => {
      if (code !== 0) {
        return res.status(400).json({ error: 'Failed to fetch video information' });
      }

      // Duration is usually in format HH:MM:SS or MM:SS
      const parts = durationStr.trim().split(':').map(Number);
      let durationInSeconds = 0;
      
      if (parts.length === 3) {
        durationInSeconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
      } else if (parts.length === 2) {
        durationInSeconds = parts[0] * 60 + parts[1];
      } else if (parts.length === 1) {
        durationInSeconds = parts[0];
      }

      const MAX_DURATION = 30 * 60; // 30 minutes in seconds

      if (durationInSeconds > MAX_DURATION) {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch(e) {}
        return res.status(400).json({ 
          error: 'Video is too long', 
          details: 'Videos longer than 30 minutes are not allowed for conversion.' 
        });
      }

      // Step 2: Proceed with conversion if duration is within limit
      const args = [
      '--cookies', 'cookies.txt',
      '-f', 'ba/bestaudio/best',
      '-x',
      '--audio-format', 'mp3',
      '--audio-quality', '0',
      '--no-playlist',
      '--no-warnings',
      '-o', outputTemplate,
      url
    ];

      const ytdlp = spawn('yt-dlp', args);

      let err = '';

      ytdlp.stderr.on('data', d => {
        err += d.toString();
        console.log(d.toString());
      });

      ytdlp.on('close', code => {

        const files = fs.readdirSync(tmpDir)
          .filter(f => f.endsWith('.mp3'));

        if (code !== 0 || files.length === 0) {
          return res.status(500).json({
            error: 'Audio conversion failed',
            details: err
          });
        }

        const mp3 = path.join(tmpDir, files[0]);
        const stat = fs.statSync(mp3);

        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': stat.size,
          'Content-Disposition': `attachment; filename="${title}.mp3"`
        });

        const stream = fs.createReadStream(mp3);

        stream.pipe(res);

        stream.on('close', () => {
          try {
            fs.rmSync(tmpDir, { recursive: true, force: true });
          } catch(e) {}
        });
      });
    });

  } catch (e) {
    res.status(500).json({
      error: 'Server error',
      details: e.message
    });
  }
});

app.listen(PORT, () => {
  console.log('Server running on', PORT);
});
