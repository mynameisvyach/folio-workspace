"""Save local PDF exports in the user's Downloads directory."""
import os
import re
import shlex
import tempfile
from itertools import count
from pathlib import Path


def pdf_filename(title):
 stem=re.sub(r'[\\/\x00-\x1f\x7f]','_',str(title or '')).strip()
 stem=re.sub(r'(?:\.[0-9]*[a-z][a-z0-9_+-]*)+\Z','',stem,flags=re.IGNORECASE|re.ASCII)
 # Leave space for a numbered suffix on filesystems with a 255 byte limit.
 stem=stem.encode()[:230].decode(errors='ignore').strip(' .')
 return (stem or 'Folio')+'.pdf'


def downloads_directory():
 home=Path.home()
 config=Path(os.environ.get('XDG_CONFIG_HOME',''))
 if not config.is_absolute():
  config=home/'.config'
 try:
  lines=(config/'user-dirs.dirs').read_text().splitlines()
 except FileNotFoundError:
  lines=[]
 for line in lines:
  key,_,value=line.strip().partition('=')
  if key!='XDG_DOWNLOAD_DIR':
   continue
  try:
   fields=shlex.split(value,comments=True)
  except ValueError:
   continue
  if len(fields)!=1:
   continue
  folder=fields[0]
  if folder=='$HOME' or folder.startswith('$HOME/'):
   folder=str(home)+folder[5:]
  if Path(folder).is_absolute():
   return Path(folder)
 return home/'Downloads'


def save_board_pdf(name,mode,render):
 if mode not in ('create','replace','copy'):
  raise ValueError('Неизвестный вариант сохранения PDF.')
 directory=downloads_directory()
 target=directory/name
 if mode=='create' and os.path.lexists(target):
  return {'conflict':name}
 raw=render()
 directory.mkdir(parents=True,exist_ok=True)
 file=tempfile.NamedTemporaryFile(dir=directory,prefix='.folio-export-',delete=False)
 pending=Path(file.name)
 try:
  with file:
   file.write(raw)
  if mode=='replace':
   os.replace(pending,target)
   return {'saved':name}
  candidates=(target,) if mode=='create' else (
   directory/f'{target.stem}-{i}.pdf' for i in count(1))
  for candidate in candidates:
   try:
    os.link(pending,candidate)
   except FileExistsError:
    continue
   return {'saved':candidate.name}
  return {'conflict':name}
 finally:
  pending.unlink(missing_ok=True)
