#!/usr/bin/env python3
"""Explicit allowlist: only installers, dependency notices and documentation."""
import hashlib
from pathlib import Path
import shutil
import sys
import subprocess
import zipfile
root = Path(__file__).resolve().parents[1]
platform = sys.argv[1]
if platform not in ('windows-x64','linux-x64'): raise SystemExit('Unknown platform')
suffix = 'nsis/*.exe' if platform=='windows-x64' else 'deb/*.deb'
files=list((root/'src-tauri/target/release/bundle').glob(suffix))
if len(files)!=1: raise SystemExit(f'Expected exactly one fresh installer, found {len(files)}')
if platform=='linux-x64':
    dependencies=subprocess.check_output(['dpkg-deb','-f',str(files[0]),'Depends'],text=True)
    if not any(item.strip().split()[0]=='pkexec' for item in dependencies.split(',')):
        raise SystemExit('DEB must depend on pkexec for authenticated updates')
out=root/'artifacts/distribution'/platform
if out.exists(): shutil.rmtree(out)
out.mkdir(parents=True,exist_ok=True)
name='Notentica-windows-x64-setup.exe' if platform=='windows-x64' else 'Notentica-linux-x64.deb'
shutil.copyfile(files[0],out/name)
downloads=[name]
if platform=='windows-x64':
    portable_name='Notentica-windows-x64-portable.zip'
    executable=root/'src-tauri/target/release/notentica-web-prototype.exe'
    with zipfile.ZipFile(out/portable_name,'w',zipfile.ZIP_DEFLATED) as archive:
        archive.write(executable,'Notentica/Notentica.exe')
        archive.writestr('Notentica/notentica.portable','')
        for source,target in [(root/'LICENSE','LICENSE'),(root/'THIRD_PARTY_NOTICES.md','THIRD_PARTY_NOTICES.md'),(root/'docs/PORTABLE.md','README.md')]:
            archive.write(source,'Notentica/'+target)
        for source in sorted((root/'artifacts/licenses').rglob('*')):
            if source.is_file():archive.write(source,'Notentica/licenses/'+source.relative_to(root/'artifacts/licenses').as_posix())
    downloads.append(portable_name)
(out/'SHA256SUMS.txt').write_text(''.join(hashlib.sha256((out/file).read_bytes()).hexdigest()+'  '+file+'\n' for file in downloads),encoding='utf-8')
print(out)
