// SPDX-License-Identifier: AGPL-3.0-or-later
// Video and audio through FFmpeg (gyan.dev's essentials build, GPL-3.0+, fetched into native/bin by tools/fetch-tools.js, or a system
// FFmpeg). Runs as a separate process.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { killOnCancel, currentContext, CancelledError } = require('../../engine-kit/context');
const { uniquePath } = require('../../engine-kit/outputs');
const { scaled } = require('../../engine-kit/progress');
const { VIDEO, VIDEO_SOURCES, AUDIO, AUDIO_SOURCES } = require('../../catalog/formats');
const { pick } = require('../../catalog/compress-levels');
const { audioPlan, lateTags, videoPlan, compressible } = require('./compress');
const { addTags } = require('./mp4-tags');
const { coverStreams, oggMetadata, attachments } = require('./cover-art');
const { pictureMetadata } = require('../../lib/image-input');
const { withTempDir } = require('#shared/node/fs');
const log = require('#shared/node/log');
const { track } = require('#shared/node/process');
const { inApp } = require('#shared/node/paths');
const { where } = require('#shared/node/which');

function detect() {
  const exe = inApp('native', 'bin', 'ffmpeg.exe');
  return fs.existsSync(exe) ? exe : where('ffmpeg.exe');
}

const EVEN = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';                              // H.264 + yuv420p need even dimensions
const H264 = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-vf', EVEN];

// A GIF has no compression to speak of, so longer clips get fewer frames per second and a smaller picture to keep the file usable.
const GIF_MAX_SECONDS = 300;
function gifFilter(duration) {
  const [fps, width] = !duration ? [12, 640] : duration <= 10 ? [15, 720] : duration <= 30 ? [12, 640] : duration <= 90 ? [10, 480] : [8, 360];
  return `fps=${fps},scale='min(${width},iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5`;
}

// Per-target encoder settings. Audio targets drop any video stream (-vn).
const ARGS = {
  mp4: [...H264, '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'],
  mov: [...H264, '-c:a', 'aac', '-b:a', '160k'],
  mkv: [...H264, '-c:a', 'aac', '-b:a', '160k'],
  webm: ['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-c:a', 'libopus', '-b:a', '128k'],
  avi: ['-c:v', 'mpeg4', '-q:v', '3', '-vf', EVEN, '-c:a', 'libmp3lame', '-q:a', '3'],
  wmv: ['-c:v', 'wmv2', '-b:v', '3000k', '-c:a', 'wmav2', '-b:a', '160k'],
  gif: ['-an', '-loop', '0'],                                                       // -vf is added per clip, see gifFilter
  mp3: ['-vn', '-c:a', 'libmp3lame', '-q:a', '2'],
  wav: ['-vn', '-c:a', 'pcm_s16le'],
  ogg: ['-vn', '-c:a', 'libvorbis', '-q:a', '5'],
  m4a: ['-vn', '-c:a', 'aac', '-b:a', '192k'],
  flac: ['-vn', '-c:a', 'flac'],
  opus: ['-vn', '-c:a', 'libopus', '-b:a', '128k'],
  aiff: ['-vn', '-c:a', 'pcm_s16be'],
  wma: ['-vn', '-c:a', 'wmav2', '-b:a', '192k'],
};

const seconds = (h, m, s) => +h * 3600 + +m * 60 + parseFloat(s);

// The input may only be read from disk. A playlist or a container can name a web address for FFmpeg to fetch, and nothing a user
// converts may reach the network; this child process is outside Electron's request filter.
const LOCAL_ONLY = ['-protocol_whitelist', 'file'];

// What FFmpeg says about a media file. `ffmpeg -i` prints it and exits with an error, which is fine here. Tags can be long, hence the buffer.
const probe = (bin, src) => new Promise((resolve) => {
  const child = execFile(bin, ['-hide_banner', '-nostdin', ...LOCAL_ONLY, '-i', src], { windowsHide: true, timeout: 20000, maxBuffer: 1 << 24 }, (_err, _out, stderr) => resolve(stderr || ''));
  track(child);
});

const probeDuration = async (bin, src) => {
  const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(await probe(bin, src));
  return m ? seconds(m[1], m[2], m[3]) : 0;
};

function encode(bin, src, options, out, onProgress, input = []) {
  const args = ['-hide_banner', '-nostdin', '-y', ...LOCAL_ONLY, ...input, '-i', src, ...options, '-map_metadata', '0', '-progress', 'pipe:1', '-nostats', out];
  return new Promise((resolve, reject) => {
    const child = track(spawn(bin, args, { windowsHide: true }));
    const stopListening = killOnCancel(child);
    let duration = 0;
    let tail = [];
    let lastReport = 0;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => {
      const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(d);
      if (m && !duration) duration = seconds(m[1], m[2], m[3]);
      tail = [...tail, ...d.split(String.fromCharCode(10)).map((l) => l.trim()).filter(Boolean)].slice(-12);
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      const m = /out_time_(?:us|ms)=(\d+)/.exec(d);
      if (!m || !duration || !onProgress) return;
      const now = Date.now();
      if (now - lastReport < 250) return;
      lastReport = now;
      onProgress(Math.min(0.99, +m[1] / 1e6 / duration));
    });
    child.on('error', reject);
    child.on('close', (code) => {
      stopListening();
      if (currentContext()?.signal?.aborted) { fs.rmSync(out, { force: true }); return reject(new CancelledError()); }
      if (code === 0 && fs.existsSync(out)) return resolve([out]);
      fs.rmSync(out, { force: true });
      reject(new Error(tail.filter((l) => !/^(frame|size|time|bitrate|speed|progress)=/.test(l)).pop() || `ffmpeg exited with code ${code}`));
    });
  });
}

// Fewer colours is the only saving a GIF allows: every lossless attempt changed pixels. bayer 4 keeps flat areas free of bands.
const gifSmaller = (colours) => ['-an', '-fps_mode', 'passthrough', '-vf', `split[a][b];[a]palettegen=max_colors=${colours}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`];
// libvips counts plays (0 for ever); FFmpeg's -loop counts repeats after the first play (0 for ever, -1 writes no loop at all).
const loopFlag = (plays = 1) => (plays === 0 ? 0 : plays - 1 || -1);
const totalDelay = (meta) => (meta.delay || []).reduce((sum, d) => sum + d, 0);

// A result that differs in frames, total time, size or looping is not the same picture, so it is thrown away and nothing is kept.
async function shrinkGif({ src, dir, base, engines, onProgress }) {
  const before = await pictureMetadata(src, 'gif', { animated: true });
  const out = uniquePath(dir, base, path.extname(src).slice(1));
  await encode(engines.ffmpeg, src, [...gifSmaller(pick('gifColours', currentContext().level)), '-loop', String(loopFlag(before.loop))], out, onProgress);
  const after = await pictureMetadata(out, 'gif', { animated: true });
  if (['width', 'height', 'pages', 'pageHeight', 'loop'].every((k) => before[k] === after[k]) && totalDelay(before) === totalDelay(after)) return [out];
  fs.rmSync(out);
  return [];
}

// A cover that FFmpeg cannot write back as it read it is copied out as it is stored, and put in again by hand.
async function takeCovers(bin, src, covers, dir) {
  const files = [];
  for (const [i, cover] of covers.entries()) [files[i]] = await encode(bin, src, ['-map', `0:${cover.stream}`, '-c', 'copy', '-f', 'image2', '-update', '1'], path.join(dir, String(i)));
  return files;
}

async function compressAudio({ src, from, dir, base, engines, onProgress }) {
  const text = await probe(engines.ffmpeg, src);
  const options = audioPlan(from, text, fs.statSync(src).size, currentContext().level);
  if (!options) return [];
  const out = uniquePath(dir, base, path.extname(src).slice(1));
  const outs = await withTempDir(async (tmp) => {
    const ogg = from === 'ogg' || from === 'opus' ? oggMetadata(text, await takeCovers(engines.ffmpeg, src, coverStreams(text), tmp), tmp, from === 'ogg') : [];
    return encode(engines.ffmpeg, src, [...ogg, ...options], out, onProgress);
  });
  const late = lateTags(from, text);
  if (Object.keys(late).length && !addTags(outs[0], late)) log('compress: ReplayGain not kept, the tags are laid out in a way Pomelo does not edit');
  return outs;
}

// Turned pictures are stored as they are, with the note that says how to show them.
const AS_STORED = ['-noautorotate'];

// A video over a minute long is tried before it is encoded: five 2 s pieces spread over it are encoded at the setting, and a file that would
// shrink by under 10% is left alone. A shorter one is quicker to encode whole.
const TRIAL_ABOVE_SECONDS = 60;
const PIECES = [0.1, 0.3, 0.5, 0.7, 0.9];
const PIECE_SECONDS = 2;

const worthEncoding = (bin, src, plan) => withTempDir(async (dir) => {
  let bytes = 0;
  for (const [i, at] of PIECES.entries()) {
    const out = path.join(dir, `${i}.mkv`);
    await encode(bin, src, plan.picture, out, undefined, [...AS_STORED, ...plan.input, '-ss', String(plan.seconds * at - PIECE_SECONDS / 2), '-t', String(PIECE_SECONDS)]);
    bytes += fs.statSync(out).size;
  }
  return bytes * 8 / (PIECES.length * PIECE_SECONDS * 1000) <= plan.kbps * 0.9;
});

async function compressVideo({ src, from, dir, base, engines, onProgress }) {
  const text = await probe(engines.ffmpeg, src);
  const plan = videoPlan(from, text, fs.statSync(src).size, currentContext().level);
  const trial = plan.seconds > TRIAL_ABOVE_SECONDS;
  if (trial && !await worthEncoding(engines.ffmpeg, src, plan)) return [];
  if (plan.dropped) log('compress: data tracks not copied:', plan.dropped);
  const out = uniquePath(dir, base, path.extname(src).slice(1));
  return withTempDir(async (tmp) => {
    const put = attachments(text, plan.covers, await takeCovers(engines.ffmpeg, src, plan.covers, tmp));
    return encode(engines.ffmpeg, src, [...plan.options, ...put], out, trial ? scaled(onProgress, 0.05, 0.95) : onProgress, [...AS_STORED, ...plan.input]);
  });
}

module.exports = {
  name: 'ffmpeg',
  detect: () => ({ ffmpeg: detect() }),
  supports(from, to, engines) {
    if (to === 'compress') return (from === 'gif' || compressible(from)) && !!engines.ffmpeg;
    if (!engines.ffmpeg || from === to || !ARGS[to]) return false;
    if (VIDEO_SOURCES.includes(from)) return VIDEO.includes(to) || to === 'gif' || AUDIO.includes(to);
    if (AUDIO_SOURCES.includes(from)) return AUDIO.includes(to);
    return false;
  },
  async run(job) {
    const { src, from, to, dir, base, engines, onProgress } = job;
    if (to === 'compress') return from === 'gif' ? shrinkGif(job) : VIDEO_SOURCES.includes(from) ? compressVideo(job) : compressAudio(job);
    let extra = [];
    if (to === 'gif') {
      const length = await probeDuration(engines.ffmpeg, src);
      if (length > GIF_MAX_SECONDS) throw new Error(`This video is ${Math.round(length / 60)} minutes long, too long for a GIF (limit ${GIF_MAX_SECONDS / 60} minutes). Convert a shorter clip.`);
      extra = ['-vf', gifFilter(length)];
    }
    return encode(engines.ffmpeg, src, [...ARGS[to], ...extra], uniquePath(dir, base, to), onProgress);
  },
};
