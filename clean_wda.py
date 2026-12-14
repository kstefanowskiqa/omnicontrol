import pathlib, zipfile

wda_dir = pathlib.Path(r"F:\omnicontrol\wda")
zip_path = wda_dir / "WebDriverAgentRunner-Runner.zip"
ipa_path = wda_dir / "WebDriverAgent_clean.ipa"

if not zip_path.exists():
    raise SystemExit(f"Brak pliku {zip_path}. Uruchom najpierw get_wda.py.")

skipped = 0
kept = 0
with zipfile.ZipFile(zip_path, "r") as zin, zipfile.ZipFile(ipa_path, "w", compression=zipfile.ZIP_DEFLATED) as zout:
    for info in zin.infolist():
        parts = info.filename.strip("/").split("/")
        if any(p == "__MACOSX" or p.endswith(".dSYM") for p in parts):
            skipped += 1
            continue
        data = zin.read(info.filename)
        fname = info.filename.lstrip("/")
        if not fname.startswith("Payload/"):
            fname = f"Payload/{fname}"
        new_info = zipfile.ZipInfo(filename=fname, date_time=info.date_time)
        new_info.compress_type = zipfile.ZIP_STORED if info.is_dir() else zipfile.ZIP_DEFLATED
        new_info.create_system = info.create_system
        new_info.external_attr = info.external_attr
        zout.writestr(new_info, data)
        kept += 1

print(f"Usunięto plików debugowych (.dSYM): {skipped}, zapisano plików aplikacji: {kept}")
print(f"Gotowy plik do Sideloadly: {ipa_path}")