// SPDX-License-Identifier: AGPL-3.0-or-later
// MIME types for every source extension in the catalog. Each entry is what shared-mime-info
// (/usr/share/mime/globs2) resolves the extension to, plus the aliases that tools commonly report.
// Only exact types: service menus match these literally (no wildcards).
const FOLDER_MIME = 'inode/directory';

const MIME_BY_EXT = {
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  doc: ['application/msword'],
  rtf: ['application/rtf', 'text/rtf'],
  odt: ['application/vnd.oasis.opendocument.text'],
  txt: ['text/plain'],
  md: ['text/markdown'],
  html: ['text/html', 'application/xhtml+xml'],
  epub: ['application/epub+zip'],
  pdf: ['application/pdf'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  xls: ['application/vnd.ms-excel'],
  ods: ['application/vnd.oasis.opendocument.spreadsheet'],
  csv: ['text/csv'],
  tsv: ['text/tab-separated-values'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ppt: ['application/vnd.ms-powerpoint'],
  png: ['image/png'],
  jpg: ['image/jpeg'],
  webp: ['image/webp'],
  bmp: ['image/bmp'],
  gif: ['image/gif'],
  tiff: ['image/tiff'],
  avif: ['image/avif'],
  svg: ['image/svg+xml'],
  heic: ['image/heic', 'image/heif'],
  srt: ['application/x-subrip'],
  vtt: ['text/vtt'],
  zip: ['application/zip'],
  '7z': ['application/x-7z-compressed'],
  tar: ['application/x-tar'],
  gz: ['application/gzip'],
  rar: ['application/vnd.rar', 'application/x-rar'],
  folder: [FOLDER_MIME],
  mp4: ['video/mp4'],
  mov: ['video/quicktime'],
  mkv: ['video/x-matroska'],
  webm: ['video/webm'],
  avi: ['video/x-msvideo', 'video/vnd.avi'],
  wmv: ['video/x-ms-wmv', 'video/x-ms-asf'],
  m4v: ['video/x-m4v', 'video/mp4'],
  mpg: ['video/mpeg'],
  flv: ['video/x-flv'],
  mp3: ['audio/mpeg'],
  wav: ['audio/x-wav', 'audio/wav', 'audio/vnd.wave'],
  ogg: ['audio/ogg', 'audio/x-vorbis+ogg'],
  m4a: ['audio/mp4', 'audio/x-m4a'],
  flac: ['audio/flac'],
  opus: ['audio/ogg', 'audio/x-opus+ogg'],
  aiff: ['audio/x-aiff'],
  wma: ['audio/x-ms-wma'],
  aac: ['audio/aac', 'audio/x-aac'],
};

// MIME types for a list of extensions, de-duplicated, in order. Throws on an extension with no entry.
function mimeTypesFor(exts) {
  const out = [];
  for (const ext of exts) {
    const types = MIME_BY_EXT[ext];
    if (!types) throw new Error(`no MIME type for extension "${ext}"`);
    for (const t of types) if (!out.includes(t)) out.push(t);
  }
  return out;
}

module.exports = { MIME_BY_EXT, FOLDER_MIME, mimeTypesFor };
