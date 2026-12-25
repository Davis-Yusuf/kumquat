# SPDX-License-Identifier: AGPL-3.0-or-later
"""Video and audio through FFmpeg, with the arguments the desktop app uses."""
import os
import re
import time

from . import proc
from .errors import ConversionError
from ..catalog import exts_in_group, TARGET_ORDER

VIDEO = ["mp4", "mov", "mkv", "webm", "avi", "wmv"]
AUDIO = ["mp3", "wav", "ogg", "m4a", "flac", "opus", "aiff", "wma"]

EVEN = "scale=trunc(iw/2)*2:trunc(ih/2)*2"                                   # H.264 + yuv420p need even dimensions
H264 = ["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-vf", EVEN]
ARGS = {
    "mp4": [*H264, "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart"],
    "mov": [*H264, "-c:a", "aac", "-b:a", "160k"],
    "mkv": [*H264, "-c:a", "aac", "-b:a", "160k"],
    "webm": ["-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-c:a", "libopus", "-b:a", "128k"],
    "avi": ["-c:v", "mpeg4", "-q:v", "3", "-vf", EVEN, "-c:a", "libmp3lame", "-q:a", "3"],
    "wmv": ["-c:v", "wmv2", "-b:v", "3000k", "-c:a", "wmav2", "-b:a", "160k"],
    "gif": ["-an", "-loop", "0"],                                            # -vf is added per clip, see gif_filter
    "mp3": ["-vn", "-c:a", "libmp3lame", "-q:a", "2"],
    "wav": ["-vn", "-c:a", "pcm_s16le"],
    "ogg": ["-vn", "-c:a", "libvorbis", "-q:a", "5"],
    "m4a": ["-vn", "-c:a", "aac", "-b:a", "192k"],
    "flac": ["-vn", "-c:a", "flac"],
    "opus": ["-vn", "-c:a", "libopus", "-b:a", "128k"],
    "aiff": ["-vn", "-c:a", "pcm_s16be"],
    "wma": ["-vn", "-c:a", "wmav2", "-b:a", "192k"],
}

# The input may only be read from disk: a playlist or a container can name a web address for FFmpeg to fetch.
LOCAL_ONLY = ["-protocol_whitelist", "file"]
GIF_MAX_SECONDS = 300
DURATION = re.compile(r"Duration:\s*(\d+):(\d+):([\d.]+)")


def seconds(match):
    return int(match[1]) * 3600 + int(match[2]) * 60 + float(match[3])


def gif_filter(duration):
    """A GIF has no compression to speak of, so longer clips get fewer frames per second and a smaller picture."""
    fps, width = (12, 640) if not duration else (15, 720) if duration <= 10 else (12, 640) if duration <= 30 else (10, 480) if duration <= 90 else (8, 360)
    return "fps=%d,scale='min(%d,iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5" % (fps, width)


def probe_duration(ffmpeg, src, cancel):
    found = []

    def on_line(line):
        m = DURATION.search(line)
        if m and not found:
            found.append(seconds(m))

    try:
        proc.run([ffmpeg, "-hide_banner", "-nostdin", *LOCAL_ONLY, "-i", src], cancel=cancel, on_line=on_line, timeout=20)
    except proc.Failed:
        pass                                  # without an output file it always ends with an error
    return found[0] if found else 0


class Media:
    name = "ffmpeg"

    def supports(self, source, to, engines):
        if not engines["ffmpeg"] or source == to or to not in ARGS:
            return False
        sources_video = exts_in_group("video")
        if source in sources_video:
            return to in VIDEO or to == "gif" or to in AUDIO
        return source in exts_in_group("audio") and to in AUDIO

    def run(self, job):
        ffmpeg = job.engines["ffmpeg"]
        extra = []
        if job.to == "gif":
            length = probe_duration(ffmpeg, job.src, job.cancel)
            if length > GIF_MAX_SECONDS:
                raise ConversionError("This video is %d minutes long, too long for a GIF (limit %d minutes). Convert a shorter clip." % (round(length / 60), GIF_MAX_SECONDS // 60))
            extra = ["-vf", gif_filter(length)]
        out = job.out()
        state = {"duration": 0, "last": 0}

        def on_line(line):
            m = DURATION.search(line)
            if m and not state["duration"]:
                state["duration"] = seconds(m)
            m = re.match(r"out_time_(?:us|ms)=(\d+)", line)
            if m and state["duration"] and time.monotonic() - state["last"] > 0.25:
                state["last"] = time.monotonic()
                job.report(min(0.99, int(m[1]) / 1e6 / state["duration"]))

        args = [ffmpeg, "-hide_banner", "-nostdin", "-y", *LOCAL_ONLY, "-i", job.src, *ARGS[job.to], *extra,
                "-map_metadata", "0", "-progress", "pipe:1", "-nostats", out]
        try:
            proc.run(args, cancel=job.cancel, on_line=on_line, timeout=24 * 3600, max_output=256 * 1024 * 1024)
        except proc.Failed as e:
            full = next((t for t in e.tail if "No space left on device" in t), None)
            if full:
                raise ConversionError(full.strip())
            said = [t.strip() for t in e.tail if t.strip() and not re.match(r"(frame|size|time|bitrate|speed|progress|out_time\w*|total_size|fps|stream\w*|dup_frames|drop_frames)=", t.strip())]
            raise ConversionError(said[-1] if said else str(e))
        if not os.path.isfile(out):
            raise ConversionError("FFmpeg produced no output")
        return [out]
