import json, pathlib, urllib.request, zipfile

bin_dir = pathlib.Path(r"F:\omnicontrol\bin")
bin_dir.mkdir(parents=True, exist_ok=True)
zip_path = bin_dir / "libimobiledevice-win-x64.zip"

req = urllib.request.Request(
    "https://api.github.com/repos/libimobiledevice-win32/imobiledevice-net/releases?per_page=10",
    headers={"User-Agent": "OmniControl"},
)
with urllib.request.urlopen(req, timeout=20) as resp:
    releases = json.loads(resp.read().decode("utf-8"))

asset, tag = None, None
for rel in releases:
    for a in rel.get("assets", []):
        name = a["name"].lower()
        if "win-x64" in name and name.endswith(".zip"):
            asset, tag = a, rel["tag_name"]
            break
    if asset:
        break

if not asset:
    raise SystemExit("Nie znaleziono paczki win-x64.zip w wydaniach imobiledevice-net.")

print(f"Pobieranie {tag}: {asset['name']}...")
urllib.request.urlretrieve(asset["browser_download_url"], zip_path)

extracted = []
with zipfile.ZipFile(zip_path, "r") as zf:
    for info in zf.infolist():
        if info.is_dir():
            continue
        fname = pathlib.Path(info.filename).name
        if fname.lower() == "iproxy.exe" or fname.lower().endswith(".dll"):
            target = bin_dir / fname
            target.write_bytes(zf.read(info.filename))
            extracted.append(fname)

zip_path.unlink(missing_ok=True)
if not (bin_dir / "iproxy.exe").exists():
    raise SystemExit("Archiwum nie zawierało pliku iproxy.exe.")

print(f"Gotowe! Wypakowano iproxy.exe i {len(extracted) - 1} plików DLL do {bin_dir}")