import json, pathlib, urllib.request, zipfile

out_dir = pathlib.Path(r"F:\omnicontrol\wda")
out_dir.mkdir(parents=True, exist_ok=True)
zip_path = out_dir / "WebDriverAgentRunner-Runner.zip"
ipa_path = out_dir / "WebDriverAgent.ipa"

req = urllib.request.Request(
    "https://api.github.com/repos/appium/WebDriverAgent/releases?per_page=10",
    headers={"User-Agent": "OmniControl"},
)
with urllib.request.urlopen(req) as resp:
    releases = json.loads(resp.read().decode("utf-8"))

asset, tag = None, None
for rel in releases:
    for a in rel.get("assets", []):
        if a["name"] == "WebDriverAgentRunner-Runner.zip":
            asset, tag = a, rel["tag_name"]
            break
    if asset:
        break

if not asset:
    raise SystemExit("Nie znaleziono WebDriverAgentRunner-Runner.zip w ostatnich 10 wydaniach.")

print(f"Pobieranie {tag}: {asset['name']}...")
urllib.request.urlretrieve(asset["browser_download_url"], zip_path)

with zipfile.ZipFile(zip_path, "r") as zin, zipfile.ZipFile(ipa_path, "w", compression=zipfile.ZIP_DEFLATED) as zout:
    for info in zin.infolist():
        if info.filename.startswith("__MACOSX/"):
            continue
        data = zin.read(info.filename)
        fname = info.filename.lstrip("/")
        if not fname.startswith("Payload/"):
            fname = f"Payload/{fname}"
        new_info = zipfile.ZipInfo(filename=fname, date_time=info.date_time)
        new_info.compress_type = zipfile.ZIP_DEFLATED
        new_info.create_system = info.create_system
        new_info.external_attr = info.external_attr
        zout.writestr(new_info, data)

print(f"Gotowe! Plik do Sideloadly: {ipa_path}")