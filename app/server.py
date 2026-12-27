#!/usr/bin/env python3
"""Folio local web workspace. Data stays in its own per-user directory."""
import sys
import argparse,base64,io,json,os,secrets,sqlite3,tempfile,threading,time,socket,ipaddress,hashlib,re
from pathlib import Path
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from urllib.parse import urlsplit,unquote
from folio_platform import data_directory
from anki_core import Core
from exam_runtime import ExamBrowser,ExamLoginRequired,ExamPrintUnavailable,pdf_pages
from exam_answers import AnswerJobs
from board_pdf import BOARD_ATTACHMENT,export_pdf,embedded_board,validate as validate_board
from reminders import ReviewReminders
from folio_version import VERSION
from folio_autostart import autostart
from pdf_downloads import pdf_filename,save_board_pdf
from desktop_pdf import TICKET,accept_staged_pdfs,forget_staged_pdf,next_staged_pdf,read_staged_pdf
ROOT=Path(sys._MEIPASS)/'web' if getattr(sys, 'frozen', False) else Path(__file__).resolve().parent

def attachment(data,name,mime):return {'download':{'data':base64.b64encode(data).decode(),'name':name,'mime':mime}}

def import_pdf(raw,name,pages=None):
 from exam_runtime import parse_pages
 from pypdf import PdfReader
 if len(raw)>128*1024**2 or not raw.startswith(b'%PDF-'):raise ValueError('Нужен PDF до 128 МБ')
 reader=PdfReader(io.BytesIO(raw))
 if reader.is_encrypted and reader.decrypt('')==0:raise ValueError('PDF защищён паролем. Сначала сохрани незашифрованную копию.')
 total=len(reader.pages)
 chosen=parse_pages(pages,total)
 original=embedded_board(raw,reader=reader) if len(chosen)==total else None
 return {'editable':original} if original else pdf_pages(raw,name,pages,reader=reader)


def wait_desktop_pdf(workspace,payload):
 if not isinstance(payload,list) or len(payload)>256 or any(not isinstance(key,str) or not TICKET.fullmatch(key) for key in payload):
  raise ValueError('Неверный список ожидающих файлов.')
 held=set(payload)
 with workspace.lock:accept_staged_pdfs(workspace.directory,held)
 deadline=time.monotonic()+15
 while time.monotonic()<deadline:
  with workspace.lock:
   key=next_staged_pdf(workspace.directory,held)
  if key:return key
  time.sleep(.25)
 return None

class Workspace:
 def __init__(self,directory):
  self.directory=Path(directory);self.directory.mkdir(parents=True,exist_ok=True,mode=0o700)
  self.lock=threading.RLock();self.board_lock=threading.RLock();self.db_lock=threading.RLock();self.token=secrets.token_urlsafe(32);self.pdf_imports={}
  self.db=sqlite3.connect(self.directory/'folio.sqlite3',check_same_thread=False)
  self.db.execute('PRAGMA journal_mode=WAL');self.db.execute('CREATE TABLE IF NOT EXISTS data(key TEXT PRIMARY KEY,value TEXT NOT NULL)');self.db.commit()
  Core.recover(self.directory,self.get('cards-commit'))
  self.clean_pdf_imports();self.clean_print_documents();self.core=Core(self.directory);self.exam=ExamBrowser(self.directory);self.answer_jobs=AnswerJobs(self.exam);self.reminders=ReviewReminders(self)
 def clean_pdf_imports(self):
  folder=self.directory/'pdf-imports'
  cutoff=time.time()-3600
  for key,entry in list(self.pdf_imports.items()):
   if entry['time']<cutoff:self.pdf_imports.pop(key)
  active={entry['path'] for entry in self.pdf_imports.values()}
  for path in folder.glob('*.pdf'):
   if path not in active:path.unlink(missing_ok=True)

 def clean_print_documents(self):
  cutoff=time.time()-3600
  for path in (self.directory/'print-documents').glob('*.pdf'):
   try:
    if path.stat().st_mtime<cutoff:path.unlink()
   except FileNotFoundError:
    pass

 def print_document(self,board,parts):
  raw=export_pdf(board,parts,print_on_open=True)
  key=secrets.token_hex(24)
  with self.lock:
   self.clean_print_documents()
   folder=self.directory/'print-documents'
   folder.mkdir(exist_ok=True,mode=0o700)
   (folder/(key+'.pdf')).write_bytes(raw)
  return {'url':'/board-print/'+key+'.pdf'}

 def get(self,key,default=None):
  with self.db_lock:r=self.db.execute('SELECT value FROM data WHERE key=?',(key,)).fetchone()
  return json.loads(r[0]) if r else default
 def put(self,key,value,transaction=None):
  text=json.dumps(value,ensure_ascii=False,allow_nan=False)
  with self.db_lock,self.db:
   self.db.execute('INSERT OR REPLACE INTO data VALUES(?,?)',(key,text))
   if transaction:self.db.execute('INSERT OR REPLACE INTO data VALUES(?,?)',('cards-commit',json.dumps(transaction)))
 def action(self,a,p):
  if a in ('notifications-list','notifications-read','notifications-desktop'):return self.reminders.action(a,p)
  if a=='cards-load':
   with self.lock:
    state=self.get('cards',{'rev':0,'data':None})
    if state['data']:
     if self.core.mapping.get('signature')!=self.core.signature(state['data']):
      with self.core.rollback_on_error(lambda:self.get('cards-commit')) as tx:
       self.core.sync(state['data']);self.put('cards',state,tx)
     self.core.hydrate(state['data'])
    return state
  if a=='cards-save':
   with self.lock:
    old=self.get('cards',{'rev':0})
    if p.get('rev')!=old['rev']:raise ValueError('Данные изменены в другой вкладке. Экспортируй текущие карточки перед перезагрузкой, чтобы сохранить обе версии.')
    data=p['data']
    if not isinstance(data,dict) or data.get('format')!='folio-1' or not isinstance(data.get('notes'),list) or not isinstance(data.get('cards'),list) or not isinstance(data.get('decks'),list):raise ValueError('Неверный формат карточек')
    self.core.deck_paths(data['decks'])
    directions={(c['note'],c['direction']) for c in data['cards']}
    if len(directions)!=len(data['cards']):raise ValueError('Повторяющееся направление карточки')
    if any(n.get('native') and n.get('id') not in self.core.mapping['notes'] for n in data['notes']):raise ValueError('Записи с типами Anki импортируй через APKG или COLPKG')
    for note in data['notes']:
     if note.get('type') not in ('basic','reverse','cloze','choice') or not all(isinstance(note.get(side),str) for side in ('front','back')):
      raise ValueError('Неверные поля записи')
    json.dumps(data,allow_nan=False)
    with self.core.rollback_on_error(lambda:self.get('cards-commit')) as tx:
     self.core.sync(data)
     self.core.hydrate(data)
     new={'rev':old['rev']+1,'data':data}
     self.put('cards',new,tx)
    return new['rev']
  if a=='settings-save':
   with self.lock:
    state=self.get('cards',{'rev':0,'data':None})
    data=state['data'] or p['empty']
    keys={'retention','newLimit','reviewLimit','newOrder','reviewOrder','mix','bury'}
    changes=p['changes']
    if not isinstance(changes,dict) or not changes.keys()<=keys:raise ValueError('Неверные настройки')
    for key,value in changes.items():
     limits={'newLimit':(0,9999),'reviewLimit':(0,9999)}
     options={'newOrder':('deck','random'),'reviewOrder':('due','random'),'mix':('after','before','mixed')}
     if key in limits and (type(value) is not int or not limits[key][0]<=value<=limits[key][1]):raise ValueError('Неверные настройки')
     if key in options and value not in options[key]:raise ValueError('Неверные настройки')
     if key=='retention' and (type(value) not in (int,float) or not .7<=value<=.99):raise ValueError('Неверное значение удержания')
     if key=='bury' and type(value) is not bool:raise ValueError('Неверные настройки')
    if not changes:return {'rev':state['rev'],'data':data}
    data['settings'].update(changes)
    with self.core.rollback_on_error(lambda:self.get('cards-commit')) as tx:
     self.core.sync(data)
     self.core.hydrate(data)
     state={'rev':state['rev']+1,'data':data}
     self.put('cards',state,tx)
    return state
  if a.startswith('anki-'):
   with self.lock:
    if a=='anki-counts':return self.core.counts()
    if a=='anki-review-start':return self.core.begin_review(p)
    if a=='anki-review-next':return self.core.review_next(p)
    if a=='anki-review-answer':return self.core.review_answer(p)
    if a=='anki-review-undo':return self.core.review_undo(p)
    if a=='anki-review-close':return self.core.close_review(p)
    if a=='anki-filter-orders':return list(self.core.col.sched.filtered_deck_order_labels())
    if a=='anki-browse':return self.core.browse(p.get('query',''),int(p.get('offset',0)))
    if a=='anki-bulk':return self.core.bulk_cards(p)
    if a=='anki-card-stats':return self.core.card_stats(p)
    if a=='anki-graphs':return self.core.detailed_stats(p['query'],int(p['days']))
    if a=='anki-preset-optimize':return self.core.optimize_preset(p)
    if a=='anki-types':return self.core.types()
    if a=='anki-options':return self.core.deck_options(p)
    if a in ('anki-type-save','anki-custom-note','anki-options-save','anki-delete'):
     state=self.get('cards',{'rev':0,'data':p.get('empty')})
     if p['rev']!=state['rev']:raise ValueError('Коллекция изменилась. Обнови страницу.')
     data=state['data']
     with self.core.rollback_on_error(lambda:self.get('cards-commit')) as tx:
      if a=='anki-delete':
       self.core.delete_data(data,p)
      elif a=='anki-type-save':
       model=self.core.save_type(p)
       self.core.update_type_records(data,int(model['id']))
      elif a=='anki-custom-note':
       self.core.add_custom_note(data,p)
      else:
       self.core.save_deck_options(p)
       key=p['deck']
       for deck in data['decks']:
        if deck['id']==key or p.get('children') and self.core.col.decks.name(self.core.mapping['decks'][deck['id']]).startswith(self.core.col.decks.name(self.core.mapping['decks'][key])+'::'):
         deck['native_options']=True
      state['rev']+=1
      self.put('cards',state,tx)
     return state
    if a=='anki-stats':return self.core.stats(p)
    if a=='anki-export-collection':return attachment(self.core.export_collection(),'Folio.colpkg','application/octet-stream')
    if a=='anki-media':
     raw=base64.b64decode(p['raw'],validate=True)
     if len(raw)>16*1024**2:raise ValueError('Файл больше 16 МБ')
     ext=Path(p['name']).suffix.lower()
     if ext not in ('.jpg','.jpeg','.png','.webp','.gif','.mp3','.ogg','.wav','.m4a','.webm'):raise ValueError('Нужен файл изображения или аудио')
     return self.core.col.media.write_data('folio-'+secrets.token_hex(10)+ext,raw)
    if a=='anki-optimize':return self.core.optimize()
    if a=='anki-end-filter':return self.core.end_filtered()
    if a=='anki-filter':return self.core.filtered(p['deck'],p['reschedule'])
    if a=='anki-next':return self.core.next(p['deck'])
    if a=='anki-answer':return self.core.answer(p['id'],int(p['rating']))
    if a=='anki-render':return self.core.rendering(p)
    if a=='anki-undo':self.core.col.undo();return True
    if a=='anki-export':return attachment(self.core.export(p),'Folio.apkg','application/octet-stream')
    if a=='anki-import':
     state=self.get('cards',{'rev':0,'data':p['empty']})
     (self.directory/'backups').mkdir(exist_ok=True)
     self.core.col.create_backup(backup_folder=str(self.directory/'backups'),force=True,wait_for_completion=True)
     load=self.core.merge_collection if p.get('collection') else self.core.import_package
     raw=base64.b64decode(p['raw'],validate=True)
     with self.core.rollback_on_error(lambda:self.get('cards-commit'),media=True) as tx:
      state['data']=load(raw,state['data']) if p.get('collection') else load(raw,state['data'],progress=p.get('progress',True))
      state['rev']+=1
      self.put('cards',state,tx)
     return state
  if a=='stylus-save':
   if not isinstance(p,dict) or not isinstance(p.get('bindings'),list) or len(p['bindings'])!=2:raise ValueError('Неверные настройки стилуса')
   for b in p['bindings']:
    if b.get('action') not in ('eraser','pan','select','pen','marker','none') or b.get('type') not in ('pen','mouse','touch','any') or type(b.get('mask')) is not int or not 0<b['mask']<64 or not isinstance(b.get('hover'),bool) or b.get('mode','hold') not in ('hold','press'):raise ValueError('Неверное назначение кнопки')
   self.put('stylus',p);return True
  if a=='board-validate':validate_board(p);return p
  if a=='board-asset':
   if not isinstance(p,str) or len(p)>128*1024**2 or not re.fullmatch(r'data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+',p):
    raise ValueError('Неверное изображение доски')
   encoded=p.encode('ascii');key=hashlib.sha256(encoded).hexdigest()
   folder=self.directory/'board-assets';folder.mkdir(exist_ok=True)
   target=folder/key
   if not target.exists():
    with tempfile.NamedTemporaryFile(dir=folder,delete=False) as out:out.write(encoded)
    Path(out.name).replace(target)
   return key
  if a=='board-load':
   state=self.get('board',None)
   if state:
    for d in state['docs']:
     for o in d['items']:
      if o.get('asset') and not o.get('src'):
       o['src']=(self.directory/'board-assets'/o['asset']).read_text()
   return state
  if a=='board-save':
   with self.board_lock:
    old=self.get('board',{})
    if p.get('_rev',0)!=old.get('_rev',0):raise ValueError('На другом устройстве уже изменили доски. Обнови страницу, прежде чем продолжать.')
    if not isinstance(p.get('docs'),list):raise ValueError('Неверная книга досок')
    ids=set()
    for d in p['docs']:
     if not isinstance(d,dict) or not isinstance(d.get('id'),str) or not d['id'] or d['id'] in ids:raise ValueError('Неверный ID доски')
     ids.add(d['id'])
     for o in d.get('items',[]):
      if isinstance(o,dict) and o.get('asset') and not o.get('src'):
       asset=o['asset']
       if not isinstance(asset,str) or not re.fullmatch('[a-f0-9]{64}',asset) or not (self.directory/'board-assets'/asset).is_file():raise ValueError('Изображение доски не загружено')
     validate_board(d,asset_refs=True)
    p['_rev']=old.get('_rev',0)+1;self.put('board',p);return p['_rev']
  if a=='exam-login':return self.exam.start(p)
  if a=='exam-status':return self.exam.status()
  if a=='exam-logout':return self.exam.logout()
  if a=='exam-problem-ids':return self.exam.problem_ids(p)
  if a=='exam-answers-start':return self.answer_jobs.start(p)
  if a=='exam-answers-cancel':return self.answer_jobs.cancel(p)
  if a=='exam-answers-poll':return self.answer_jobs.poll(p)
  if a=='board-print':return self.print_document(p['board'],p['parts'])
  if a in ('board-export','board-export-composed'):
   board=p if a=='board-export' else p['board']
   parts=None if a=='board-export' else p['parts']
   raw=export_pdf(board,parts)
   return attachment(raw,pdf_filename(board.get('title')),'application/pdf')
  if a=='exam-import':return self.exam.load(p)
  if a=='board-pdf-info':
   from pypdf import PdfReader
   raw=base64.b64decode(p['data'],validate=True)
   if len(raw)>128*1024**2:raise ValueError('Максимум 128 МБ')
   reader=PdfReader(io.BytesIO(raw))
   if reader.is_encrypted and reader.decrypt('')==0:raise ValueError('PDF защищён паролем. Сначала сохрани незашифрованную копию.')
   folder=self.directory/'pdf-imports';folder.mkdir(exist_ok=True)
   with self.lock:
    self.clean_pdf_imports()
    if len(self.pdf_imports)>=4:raise ValueError('Сначала закрой предыдущие диалоги импорта')
    key=secrets.token_urlsafe(24);path=folder/(key+'.pdf');path.write_bytes(raw);self.pdf_imports[key]={'path':path,'name':p.get('name','PDF'),'time':time.time()}
   return {'upload':key,'pages':len(reader.pages),'editable':BOARD_ATTACHMENT in reader.attachments}
  if a=='board-pdf-cancel':
   with self.lock:entry=self.pdf_imports.pop(p,None)
   if entry:entry['path'].unlink(missing_ok=True)
   return True
  if a=='board-pdf':
   entry=self.pdf_imports.get(p.get('upload')) if p.get('upload') else None
   if p.get('upload') and not entry:raise ValueError('Файл уже закрыт или устарел. Выбери его снова.')
   raw=entry['path'].read_bytes() if entry else base64.b64decode(p['data'],validate=True)
   result=import_pdf(raw,entry['name'] if entry else p.get('name','PDF'),p.get('pages'))
   if entry:entry['path'].unlink(missing_ok=True);self.pdf_imports.pop(p['upload'],None)
   return result
  raise ValueError('Неизвестное действие')

class Server(ThreadingHTTPServer):
 daemon_threads=True
 allow_reuse_address=True
class Handler(SimpleHTTPRequestHandler):
 def __init__(self,*a,**kw):super().__init__(*a,directory=str(ROOT),**kw)
 def log_message(self,*args):pass
 def send(self,status,data,mime='application/json'):
  raw=data if isinstance(data,bytes) else json.dumps(data,ensure_ascii=False).encode()
  self.send_response(status);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(raw)));self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.end_headers();self.wfile.write(raw)
 def allowed(self):
  host=self.headers.get('Host','').split(':')[0].lower()
  if host in self.server.hosts:return True
  try:return isinstance(ipaddress.ip_address(host),ipaddress.IPv4Address) and ipaddress.ip_address(host).is_private
  except ValueError:return False
 def do_GET(self):
  if not self.allowed():return self.send(403,{'error':'Недопустимый адрес'})
  path=urlsplit(self.path).path
  if path.startswith('/board-print/'):
   key=path.removeprefix('/board-print/')
   if not re.fullmatch(r'[0-9a-f]{48}\.pdf',key):return self.send(404,{'error':'Документ печати не найден'})
   pdf=self.server.workspace.directory/'print-documents'/key
   try:
    if time.time()-pdf.stat().st_mtime>3600:return self.send(404,{'error':'Предпросмотр печати устарел'})
    raw=pdf.read_bytes()
   except FileNotFoundError:return self.send(404,{'error':'Документ печати не найден'})
   return self.send(200,raw,'application/pdf')
  if path.startswith('/media/'):
   name=unquote(path[7:])
   if not name or Path(name).name!=name:return self.send(404,{'error':'Не найдено'})
   folder=Path(self.server.workspace.core.col.media.dir());target=folder/name
   if not target.is_file():return self.send(404,{'error':'Не найдено'})
   import mimetypes
   mime=mimetypes.guess_type(name)[0] or 'application/octet-stream'
   if not mime.startswith(('image/','audio/','video/')) or mime=='image/svg+xml':return self.send(404,{'error':'Формат не поддерживается'})
   return self.send(200,target.read_bytes(),mime)
  if path=='/health':return self.send(200,{'app':'folio','version':VERSION,'host':self.server.server_address[0]})
  if path=='/boot.js':
   data='window.LOCAL_TOKEN='+json.dumps(self.server.workspace.token)+';window.STYLUS_BOOT='+json.dumps(self.server.workspace.get('stylus'))+';'
   return self.send(200,data.encode(),'text/javascript; charset=utf-8')
  if path.endswith(('.py','.sqlite3','.cookies')) or '/.' in path:return self.send(404,{'error':'Не найдено'})
  if path=='/':self.path='/index.html'
  return super().do_GET()
 def list_directory(self,path):self.send_error(404);return None
 def do_POST(self):
  if not self.allowed():return self.send(403,{'error':'Недопустимый адрес'})
  origin=self.headers.get('Origin')
  if origin and urlsplit(origin).netloc!=self.headers.get('Host'):return self.send(403,{'error':'Недопустимый источник'})
  if urlsplit(self.path).path!='/api' or not secrets.compare_digest(self.headers.get('X-Study-Token',''),self.server.workspace.token):return self.send(403,{'error':'Обнови страницу и повтори'})
  try:
   length=int(self.headers.get('Content-Length','0'))
   if not 0<length<200*1024**2:raise ValueError('Размер запроса превышен')
   data=json.loads(self.rfile.read(length));action=data['action'];payload=data.get('payload')
   if action in ('autostart-get','autostart-set','desktop-pdf-get','desktop-pdf-done','desktop-pdf-next','board-save-pdf'):
    host=urlsplit('//'+self.headers.get('Host','')).hostname
    if not ipaddress.ip_address(self.client_address[0]).is_loopback or host not in ('localhost','127.0.0.1'):
     return self.send(403,{'error':'Это действие доступно только на этом компьютере'})
    if action=='autostart-set' and type(payload) is not bool:raise ValueError('Неверное значение автозапуска')
    workspace=self.server.workspace
    if action=='desktop-pdf-next':
     value=wait_desktop_pdf(workspace,payload)
    elif action=='desktop-pdf-get':
     raw,name=read_staged_pdf(workspace.directory,payload)
     value=import_pdf(raw,name)
    elif action=='desktop-pdf-done':
     forget_staged_pdf(workspace.directory,payload)
     value=True
    elif action=='board-save-pdf':
     board=payload['board']
     value=save_board_pdf(pdf_filename(board.get('title')),payload['mode'],lambda:export_pdf(board,payload.get('parts')))
    else:
     with workspace.lock:value=autostart(payload if action=='autostart-set' else None)
   else:value=self.server.workspace.action(action,payload)
   self.send(200,{'value':value})
  except ExamLoginRequired as e:self.send(401,{'error':str(e),'code':'exam-login-required'})
  except ExamPrintUnavailable as e:self.send(400,{'error':str(e),'code':'exam-print-unavailable'})
  except Exception as e:self.send(400,{'error':str(e)})

def main():
 parser=argparse.ArgumentParser();parser.add_argument('--strictPort',action='store_true');parser.add_argument('--port',type=int,default=18748);parser.add_argument('--host',default='127.0.0.1');parser.add_argument('--data',default=str(data_directory()));args=parser.parse_args()
 ws=Workspace(args.data);server=Server((args.host,args.port),Handler);server.workspace=ws
 server.hosts={'localhost','127.0.0.1','folio.lan',socket.gethostname().lower(),socket.gethostname().lower()+'.local'}
 import subprocess
 try:server.hosts.update(subprocess.check_output(['hostname','-I'],text=True,stderr=subprocess.DEVNULL).split())
 except Exception:pass
 threading.Thread(target=ws.reminders.run,daemon=True,name='folio-reminders').start()
 print(f'Folio: http://localhost:{args.port}',flush=True);server.serve_forever()
if __name__=='__main__':main()
