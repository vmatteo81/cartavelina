#!/usr/bin/env python3
"""Pacchetto per il Chrome Web Store: stesso codice, permessi al minimo. python3 store/build.py [cartella]"""
import json, pathlib, shutil, sys, zipfile
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else root / "target" / "store").resolve()
ext = out / "cartavelina"
if ext.exists(): shutil.rmtree(ext)
shutil.copytree(root / "extension", ext, ignore=shutil.ignore_patterns("prova.json"))
m = json.loads((ext / "manifest.json").read_text())
del m["key"], m["browser_specific_settings"], m["background"]["scripts"]
m["permissions"] = [p for p in m["permissions"] if p not in ("nativeMessaging", "management")]
m["optional_permissions"] = ["management"]
(ext / "manifest.json").write_text(json.dumps(m, indent=2, ensure_ascii=False) + "\n")
zip_path = out / f"cartavelina-{m['version']}.zip"
with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted(ext.rglob("*")):
        if f.is_file(): z.write(f, f.relative_to(ext))
print(zip_path)
