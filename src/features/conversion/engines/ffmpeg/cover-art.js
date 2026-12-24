// SPDX-License-Identifier: AGPL-3.0-or-later
// What FFmpeg cannot write back as it read it: the cover of an Ogg file, the covers of a Matroska file and the chapters of an Ogg Vorbis file.
// They are read from the `ffmpeg -i` report here and put in again around the new file. Nothing here starts a process.
const fs = require('fs');
const path = require('path');

// The names FFmpeg prints for a picture's type; the position is the number the FLAC picture block stores.
const PICTURE_TYPES = ['Other', "32x32 pixels 'file icon' (PNG only)", 'Other file icon', 'Cover (front)', 'Cover (back)', 'Leaflet page', 'Media (e.g. label side of CD)',
  'Lead artist/lead performer/soloist', 'Artist/performer', 'Conductor', 'Band/Orchestra', 'Composer', 'Lyricist/text writer', 'Recording location',
  'During recording', 'During performance', 'Movie/video screen capture', 'A bright coloured fish', 'Illustration', 'Band/artist logotype', 'Publisher/Studio logotype'];
const MIME = { mjpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', tiff: 'image/tiff', webp: 'image/webp' };

const tag = (block, key) => new RegExp(`^ {6}${key} *: ([^\\r\\n]*)`, 'mi').exec(block)?.[1];

// The pictures of a file, in the order of the report. A stream line starts with exactly two spaces, which a tag's text cannot imitate: its
// continuation lines are indented to the tag column.
const coverStreams = (text) => text.split(/^(?= {2}Stream #)/m).flatMap((chunk) => {
  const m = /^ {2}Stream #0:(\d+)[^\r\n]*?: Video: (\w+)[^\r\n]*?, (\d+)x(\d+)[^\r\n]*\(attached pic\)/.exec(chunk);
  return m ? [{ stream: +m[1], codec: m[2], width: +m[3], height: +m[4], type: tag(chunk, 'comment'), title: tag(chunk, 'title'), filename: tag(chunk, 'filename'), mimetype: tag(chunk, 'mimetype') }] : [];
});

const word = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const sized = (s) => { const b = Buffer.from(s); return Buffer.concat([word(b.length), b]); };

// The FLAC picture block that an Ogg comment holds, base64 encoded. FFmpeg does not report the colour depth or the number of colours, and players do not use them.
function pictureBlock(cover, data) {
  const type = PICTURE_TYPES.indexOf(cover.type);
  return Buffer.concat([word(type < 0 ? 3 : type), sized(MIME[cover.codec]), sized(cover.title ?? ''), word(cover.width), word(cover.height), word(0), word(0), word(data.length), data]).toString('base64');
}

const two = (n, width = 2) => String(n).padStart(width, '0');
const stamp = (seconds) => {
  const ms = Math.round(seconds * 1000);
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}.${two(ms % 1000, 3)}`;
};
const escaped = (value) => value.replace(/[=;#\\\n]/g, '\\$&');

// FFmpeg's Ogg muxer writes chapters for Opus and not for Vorbis, so a Vorbis file gets them back as the CHAPTERnnn comments they were read from.
const chapterLines = (text) => [...text.matchAll(/^ {4}Chapter #\S+: start ([\d.]+), end [\d.]+\r?\n(?: {6}Metadata:\r?\n {8}title *: ([^\r\n]*))?/gm)].flatMap((m, i) => {
  const key = `CHAPTER${two(i + 1, 3)}`;
  return [`${key}=${stamp(+m[1])}`, ...(m[2] ? [`${key}NAME=${escaped(m[2])}`] : [])];
});

// The options that put one cover and the chapters of a Vorbis file into the Ogg file through an ffmetadata input, or none when there is nothing to put.
// The input comes before the other options, which map from input 0. `files` holds the pictures that were copied out, in the order of coverStreams.
function oggMetadata(text, files, dir, vorbis) {
  const [cover] = coverStreams(text);
  const lines = [...(cover ? [`METADATA_BLOCK_PICTURE=${escaped(pictureBlock(cover, fs.readFileSync(files[0])))}`] : []), ...(vorbis ? chapterLines(text) : [])];
  if (!lines.length) return [];
  const file = path.join(dir, 'tags.txt');
  fs.writeFileSync(file, `;FFMETADATA1\n${lines.join('\n')}\n`);
  return ['-f', 'ffmetadata', '-i', file, '-map_metadata:g', '1:g'];
}

// FFmpeg writes a Matroska picture back as a second film track, so each is attached again as a file with the name, type and title it had. The
// output's attachments are numbered from the ones the file already holds (fonts, subtitles files), which are copied first.
function attachments(text, covers, files) {
  const held = (text.match(/^ {2}Stream #\S+: Attachment:/gm) || []).length;
  return covers.flatMap((cover, i) => ['-attach', files[i], ...['filename', 'mimetype', 'title'].filter((k) => cover[k] !== undefined).flatMap((k) => [`-metadata:s:t:${held + i}`, `${k}=${cover[k]}`])]);
}

module.exports = { coverStreams, oggMetadata, attachments };
