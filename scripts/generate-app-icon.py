import struct
import zlib
from pathlib import Path


def png_chunk(chunk_type, data):
    payload = chunk_type + data
    return struct.pack(">I", len(data)) + payload + struct.pack(">I", zlib.crc32(payload) & 0xffffffff)


def make_png(size):
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            cx = x - size / 2
            cy = y - size / 2
            radius = (cx * cx + cy * cy) ** 0.5
            if radius < size * 0.43:
                outer = int(36 + 25 * (x / size))
                rows.extend((outer, 24, 62, 255))
            else:
                rows.extend((12, 18, 32, 255))

            if radius < size * 0.28:
                rows[-4:] = bytes((220, 173, 74, 255))

    signature = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return signature + png_chunk(b"IHDR", ihdr) + png_chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + png_chunk(b"IEND", b"")


def make_ico(png):
    return struct.pack("<HHH", 0, 1, 1) + struct.pack("<BBBBHHII",
        0,
        0,
        0,
        0,
        1,
        32,
        len(png),
        6 + 16,
    ) + png


output_dir = Path(__file__).resolve().parents[1] / "src-tauri" / "icons"
output_dir.mkdir(parents=True, exist_ok=True)

png = make_png(1024)
(output_dir / "icon.png").write_bytes(png)

# Tauri uses icon.ico for Windows resources. Store a 256 px PNG entry in the ICO container.
ico_png = make_png(256)
(output_dir / "icon.ico").write_bytes(make_ico(ico_png))
