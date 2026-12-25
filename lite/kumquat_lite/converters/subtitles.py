# SPDX-License-Identifier: AGPL-3.0-or-later
"""Subtitles: SRT <-> VTT, and plain-text export."""
import re

from .errors import ConversionError
from .files import read_text, write_text

TIME = re.compile(r"(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})")


def to_ms(stamp):
    m = TIME.search(stamp)
    if not m:
        return None
    return int(m[1] or 0) * 3600000 + int(m[2]) * 60000 + int(m[3]) * 1000 + int(m[4].ljust(3, "0"))


def stamp(ms, sep):
    return "%02d:%02d:%02d%s%03d" % (ms // 3600000, ms // 60000 % 60, ms // 1000 % 60, sep, ms % 1000)


def parse(text):
    """-> [(start, end, text)]. Works for both formats: a cue is any block with a "-->" line."""
    blocks = re.split(r"\n{2,}", text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n"))
    cues = []
    for block in blocks:
        lines = block.split("\n")
        at = next((i for i, l in enumerate(lines) if "-->" in l), -1)
        if at < 0:                                             # WEBVTT header, NOTE, STYLE, REGION blocks
            continue
        a, b = lines[at].split("-->")[:2]
        start, end = to_ms(a), to_ms(b)
        body = "\n".join(lines[at + 1:]).strip()
        if start is not None and end is not None and body:
            cues.append((start, end, body))
    return cues


def plain(s):
    s = re.sub(r"<[^>]+>", "", re.sub(r"\{\\[^}]*\}", "", s))
    return s.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").strip()


class Subtitles:
    name = "subtitle"

    def supports(self, source, to, engines):
        return (source == "srt" and to in ("vtt", "txt")) or (source == "vtt" and to in ("srt", "txt"))

    def run(self, job):
        cues = parse(read_text(job.src))
        if not cues:
            raise ConversionError("No subtitle cues found in this file")
        if job.to == "srt":
            body = "\n".join("%d\n%s --> %s\n%s\n" % (i + 1, stamp(a, ","), stamp(b, ","), t) for i, (a, b, t) in enumerate(cues))
        elif job.to == "vtt":
            body = "WEBVTT\n\n" + "\n".join("%s --> %s\n%s\n" % (stamp(a, "."), stamp(b, "."), t) for a, b, t in cues)
        else:
            body = "\n".join(filter(None, (plain(t) for _, _, t in cues))) + "\n"
        out = job.out()
        write_text(out, body)
        return [out]
