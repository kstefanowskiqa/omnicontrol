from datetime import datetime
import pathlib

HEIC_EXTS = {".heic", ".heif"}

_HEIF_READY = False
try:
    from PIL import Image, ImageOps
    import pillow_heif

    pillow_heif.register_heif_opener()
    _HEIF_READY = True
except Exception:
    Image = None  # type: ignore[assignment]
    ImageOps = None  # type: ignore[assignment]
    _HEIF_READY = False


def heic_converter_available() -> bool:
    """Zwraca True, jeśli Pillow i pillow-heif są gotowe do konwersji HEIC -> JPG."""
    return _HEIF_READY


def is_heic_filename(filename: str) -> bool:
    return pathlib.PurePosixPath(filename).suffix.lower() in HEIC_EXTS


def build_photo_target_rel(
    rel_dcim: str,
    mtime: float | None,
    organize_by_date: bool,
    convert_heic: bool,
    seen_targets: set[str] | None = None,
) -> tuple[str, bool]:
    """Wyznacza docelową ścieżkę względną i informację, czy plik ma być konwertowany do JPG."""
    pure = pathlib.PurePosixPath(rel_dcim)
    orig_name = pure.name
    parent_tag = pure.parent.name if pure.parent.name not in ("", ".", "/") else ""

    will_convert = bool(convert_heic and _HEIF_READY and is_heic_filename(orig_name))
    out_name = f"{pure.stem}.jpg" if will_convert else orig_name

    if organize_by_date:
        if mtime is not None and mtime > 0:
            try:
                dt = datetime.fromtimestamp(mtime)
                date_dir = f"{dt.year:04d}/{dt.year:04d}-{dt.month:02d}"
            except (OSError, OverflowError, ValueError):
                date_dir = "Bez_daty"
        else:
            date_dir = "Bez_daty"

        candidate = f"{date_dir}/{out_name}"
        if seen_targets is not None and candidate.lower() in seen_targets:
            prefix = f"{parent_tag}_" if parent_tag else "dup_"
            candidate = f"{date_dir}/{prefix}{out_name}"
            idx = 2
            while candidate.lower() in seen_targets:
                c_pure = pathlib.PurePosixPath(out_name)
                candidate = f"{date_dir}/{prefix}{c_pure.stem}_{idx}{c_pure.suffix}"
                idx += 1
        if seen_targets is not None:
            seen_targets.add(candidate.lower())
        return candidate, will_convert

    candidate = f"{pure.parent.as_posix()}/{out_name}" if parent_tag else out_name
    if seen_targets is not None:
        seen_targets.add(candidate.lower())
    return candidate, will_convert


def convert_heic_to_jpg(
    src_path: pathlib.Path,
    dst_path: pathlib.Path,
    quality: int = 92,
) -> None:
    """Konwertuje plik HEIC/HEIF do JPG z zachowaniem poprawnej orientacji i metadanych EXIF."""
    if not _HEIF_READY or Image is None or ImageOps is None:
        raise RuntimeError("Konwerter HEIC (pillow-heif) nie jest zainstalowany.")

    with Image.open(src_path) as raw_img:
        exif_bytes: bytes | None = None
        try:
            exif = raw_img.getexif()
            if exif:
                if 274 in exif:
                    exif[274] = 1  # Orientation = Normal (po transpozycji pikseli)
                exif_bytes = exif.tobytes()
        except Exception:
            exif_bytes = None

        transposed = ImageOps.exif_transpose(raw_img)
        rgb = transposed.convert("RGB")
        save_kwargs: dict = {
            "format": "JPEG",
            "quality": max(70, min(98, int(quality))),
            "subsampling": 0,
            "optimize": True,
        }
        if exif_bytes:
            save_kwargs["exif"] = exif_bytes
        rgb.save(dst_path, **save_kwargs)
