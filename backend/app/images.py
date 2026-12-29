"""What an uploaded image really is, read from its first bytes."""

_SIGNATURES = ((b"\x89PNG\r\n\x1a\n", "image/png"), (b"\xff\xd8\xff", "image/jpeg"),
               (b"GIF87a", "image/gif"), (b"GIF89a", "image/gif"))  # WebP: sniff_image


def sniff_image(data: bytes) -> str | None:
    """The type from the file's first bytes (PNG, JPEG, WebP or GIF), else None. What the
    browser declared and the file's name are never trusted; SVG is never an image here."""
    for magic, mime in _SIGNATURES:
        if data.startswith(magic):
            return mime
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def is_whole_image(data: bytes, mime: str) -> bool:
    """The file's own structure holds from its first byte to its end, and it has a size. Pixels
    are not decoded: this catches cut-off, damaged and disguised files, not every bad one."""
    check = {"image/png": _whole_png, "image/jpeg": _whole_jpeg, "image/webp": _whole_webp}.get(mime)
    return check is not None and check(data)


def _whole_png(data: bytes) -> bool:
    """Chunks from IHDR to IEND, with image data between them and nothing after."""
    if data[12:16] != b"IHDR" or not (_number(data[16:20]) and _number(data[20:24])):
        return False
    at, has_pixels = 8, False
    while at + 12 <= len(data):
        kind, end = data[at + 4:at + 8], at + 12 + _number(data[at:at + 4])
        if kind == b"IEND":
            return has_pixels and end == len(data)
        has_pixels = has_pixels or kind == b"IDAT"
        at = end
    return False


# a frame header: every SOFn marker but the three codes in that range used for tables
_JPEG_FRAMES = frozenset(range(0xC0, 0xD0)) - {0xC4, 0xC8, 0xCC}


def _whole_jpeg(data: bytes) -> bool:
    """Segments to the start of the scan, one giving the size, and the end marker last (some
    cameras pad the file with zeros)."""
    if not data.rstrip(b"\x00").endswith(b"\xff\xd9"):
        return False
    at, sized = 2, False
    while at + 4 <= len(data) and data[at] == 0xFF:
        marker, length = data[at + 1], _number(data[at + 2:at + 4])
        if marker == 0xFF:  # a fill byte
            at += 1
            continue
        if marker == 0xDA:
            return sized
        if length < 2:
            return False
        if marker in _JPEG_FRAMES:
            sized = bool(_number(data[at + 5:at + 7]) and _number(data[at + 7:at + 9]))
        at += 2 + length
    return False


def _whole_webp(data: bytes) -> bool:
    """A RIFF file as long as it says, whose chunks fill it and include an image."""
    if int.from_bytes(data[4:8], "little") + 8 != len(data):
        return False
    at, has_pixels = 12, False
    while at + 8 <= len(data):
        size = int.from_bytes(data[at + 4:at + 8], "little")
        has_pixels = has_pixels or (size > 0 and data[at:at + 4] in (b"VP8 ", b"VP8L", b"ANMF"))
        at += 8 + size + size % 2
    return has_pixels and at == len(data)


def _number(data: bytes) -> int:
    return int.from_bytes(data, "big")
