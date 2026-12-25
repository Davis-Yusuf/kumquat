# SPDX-License-Identifier: AGPL-3.0-or-later
"""Pictures (worker task; Pillow, PyMuPDF). Pictures are turned upright as their file says, brought to sRGB when they carry a
colour profile, and flattened on white for the formats without transparency."""
import io
import warnings

QUALITY = {"jpg": 92, "webp": 90}


def _open(src, source):
    from PIL import Image

    Image.MAX_IMAGE_PIXELS = None
    warnings.simplefilter("ignore")
    if source == "svg":                                              # librsvg is absent: MuPDF draws it
        import pymupdf
        with pymupdf.open(src, filetype="svg") as doc:
            pix = doc[0].get_pixmap(dpi=192, alpha=True)
            return Image.open(io.BytesIO(pix.tobytes("png")))
    try:
        return Image.open(src)
    except Exception:
        raise RuntimeError("Could not read this picture. It may be damaged")


def _to_srgb(im, icc):
    from PIL import ImageCms

    alpha = im.getchannel("A") if im.mode in ("RGBA", "LA") else None
    if im.mode in ("RGBA", "LA"):
        im = im.convert(im.mode[:-1])
    try:
        made = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(icc)), ImageCms.createProfile("sRGB"), outputMode="RGB")
    except Exception:                                                # a profile that does not fit the picture is ignored
        made = im.convert("RGB")
    if alpha is not None:
        made.putalpha(alpha)
    return made


def _normalise(im, oriented):
    """-> L, RGB or RGBA, upright, sRGB."""
    from PIL import ImageOps

    icc = im.info.get("icc_profile")
    transparent = "transparency" in im.info
    if not oriented:
        try:
            im = ImageOps.exif_transpose(im)
        except Exception:
            pass
    if im.mode.startswith("I;16") or im.mode == "I":                 # 16 bit: keep the upper eight
        im = im.convert("I").point(lambda v: v * (1 / 256)).convert("L")
        icc = None
    if im.mode == "P":
        im = im.convert("RGBA" if transparent else "RGB")
    elif im.mode in ("L", "RGB") and transparent:
        im = im.convert("RGBA")
    elif im.mode in ("LA", "PA", "RGBa", "La"):
        im = im.convert("RGBA")
    elif im.mode in ("1", "F"):
        im = im.convert("L")
    if icc:
        im = _to_srgb(im, icc)
    if im.mode not in ("L", "RGB", "RGBA"):
        im = im.convert("RGB")
    im.info = {}                                                     # no metadata of the old file goes along
    return im


def _flatten(im):
    from PIL import Image

    if im.mode != "RGBA":
        return im
    white = Image.new("RGB", im.size, (255, 255, 255))
    white.paste(im, mask=im.getchannel("A"))
    return white


def _palette(im):
    """For GIF: 255 colours and one for "see-through"."""
    from PIL import Image

    if im.mode != "RGBA" or im.getchannel("A").getextrema()[0] >= 128:
        return _flatten(im).convert("P", palette=Image.ADAPTIVE, colors=256), None
    made = _flatten(im).convert("P", palette=Image.ADAPTIVE, colors=255)
    made.paste(255, mask=im.getchannel("A").point(lambda a: 255 if a < 128 else 0))
    return made, 255


def _save(im, out, to):
    if to == "png":
        im.save(out, "PNG")
    elif to == "jpg":
        _flatten(im).save(out, "JPEG", quality=QUALITY["jpg"], optimize=True)
    elif to == "webp":
        im.save(out, "WEBP", quality=QUALITY["webp"], method=4)
    elif to == "tiff":
        im.save(out, "TIFF", compression="tiff_lzw")
    elif to == "bmp":
        _flatten(im).convert("RGB").save(out, "BMP")
    elif to == "gif":
        made, see_through = _palette(im)
        made.save(out, "GIF", **({} if see_through is None else {"transparency": see_through}))


def _animate(im, out, to):
    frames, durations = [], []
    loop = im.info.get("loop")
    for n in range(im.n_frames):
        im.seek(n)
        im.load()
        durations.append(int(im.info.get("duration") or 100))
        frames.append(im.convert("RGBA"))
    if to == "webp":
        frames[0].save(out, "WEBP", save_all=True, append_images=frames[1:], duration=durations, loop=1 if loop is None else loop, quality=QUALITY["webp"], method=4, background=(0, 0, 0, 0))
        return
    see_through = any(f.getchannel("A").getextrema()[0] < 128 for f in frames)
    made = [_palette(f)[0] for f in frames]
    options = {"save_all": True, "append_images": made[1:], "duration": durations}
    if loop is not None:
        options["loop"] = loop
    if see_through:
        options.update(transparency=255, disposal=2)
    made[0].save(out, "GIF", **options)


def _to_pdf(src, source, raw, im, out):
    import pymupdf

    # A plain upright sRGB or grey JPEG goes in as it is; anything else as its pixels.
    icc = raw.info.get("icc_profile")
    plain = (raw.format == "JPEG" and raw.mode in ("L", "RGB") and raw.getexif().get(0x0112, 1) == 1
             and (not icc or b"sRGB" in icc.replace(b"\0", b"")))
    doc = pymupdf.open()
    k = min(0.75, 842 / max(im.size))                                # px -> pt, capped to about A4
    page = doc.new_page(width=im.width * k, height=im.height * k)
    if plain:
        with open(src, "rb") as f:
            page.insert_image(page.rect, stream=f.read(), keep_proportion=False)
    else:
        data = io.BytesIO()
        im.save(data, "PNG")
        page.insert_image(page.rect, stream=data.getvalue(), keep_proportion=False)
    doc.save(out, deflate=True, garbage=3)


def image(src, source, out, to, oriented=False):
    raw = _open(src, source)
    if source in ("gif", "webp") and to in ("gif", "webp") and getattr(raw, "n_frames", 1) > 1:      # every frame; others take the first
        _animate(raw, out, to)
        return
    info = dict(raw.info)
    try:
        raw.load()
    except Exception:
        raise RuntimeError("Could not read this picture. It may be damaged")
    im = _normalise(raw.copy() if to == "pdf" else raw, oriented)
    if to == "pdf":
        raw.info.update(info)
        _to_pdf(src, source, raw, im, out)
    else:
        _save(im, out, to)


TASKS = {"image": image}
