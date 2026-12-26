"""First-party sdamgia login and authenticated PDF download; passwords are not stored."""
import base64,gzip,http.cookiejar,json,re,shutil,subprocess,tempfile,threading,urllib.request,urllib.error
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from folio_version import VERSION
from urllib.parse import urlsplit,parse_qs,urlencode,urljoin
PDFIUM_LOCK = threading.Lock()
SUBJECTS={'phys-ege','math-ege','mathb-ege','rus-ege','inf-ege','chem-ege','bio-ege','hist-ege','soc-ege','geo-ege','en-ege','de-ege','fr-ege','sp-ege','lit-ege'}
VARIANT_SUBJECTS={'phys-ege','math-ege','rus-ege','inf-ege'}
class ExamLoginRequired(ValueError):
 def __init__(self):
  super().__init__('Для этого варианта нужен доступ. Войди в аккаунт Решу ЕГЭ, которому доступен вариант.')

class ExamPrintUnavailable(ValueError):
 def __init__(self):
  super().__init__('Страница варианта открывается, но Решу ЕГЭ не выдал PDF для этой сессии. Открой версию для печати в браузере, сохрани PDF и импортируй его в Folio.')

class ExamResponseError(ValueError):
 def __init__(self,status):
  self.status=status
  super().__init__(f'Решу ЕГЭ вернул ошибку {status}. Повтори позже или импортируй PDF.')

def access_error(text):
 text=' '.join(text.casefold().split())
 if any(phrase in text for phrase in ('вариант не найден','такого варианта нет','вариант удалён','вариант удален')):
  return ValueError('Решу ЕГЭ не нашёл этот вариант. Проверь ссылку.')
 if any(phrase in text for phrase in ('необходимо авторизоваться','необходимо войти','требуется авторизация',
    'доступ запрещ','нет доступа','доступ ограничен','войдите в аккаунт','только авторизованным')):
  return ExamLoginRequired()
 return None

def html_access_error(raw):
 html=raw.decode('utf-8','replace')
 if re.search(r'cf-chl-|challenge-platform|проверка браузера|введите код с картинки|подтвердите, что вы не робот',html,re.I):
  return ValueError('Решу ЕГЭ запросил проверку браузера. Открой вариант в браузере и импортируй скачанный PDF.')
 visible=re.sub(r'<(script|style)\b[^>]*>.*?</\1>', ' ',html,flags=re.I|re.S)
 visible=re.sub(r'<[^>]*>',' ',visible)
 return access_error(unescape(visible))

class VariantLinks(HTMLParser):
 def __init__(self,base,variant):
  super().__init__()
  self.base=base
  self.variant=variant
  self.pdf={}
  self.tasks=False
  self.problem_links=[]
  self.tail=''

 def handle_data(self,text):
  self.tail=(self.tail+text)[-140:]

 def positions(self):
  if self.problem_links and all(number is not None for number,_ in self.problem_links):
   numbered=dict(reversed(self.problem_links))
   return [{'number':n,'id':numbered.get(n)} for n in range(1,min(max(numbered),80)+1)]
  return [{'number':n,'id':key} for n,(_,key) in enumerate(self.problem_links[:80],1)]

 def handle_starttag(self,tag,attrs):
  if tag!='a':return
  href=dict(attrs).get('href')
  if not href:return
  try:
   url=urljoin(self.base,href)
   parts=urlsplit(url)
   if (parts.scheme!='https' or parts.hostname!=urlsplit(self.base).hostname
       or parts.username is not None or parts.port not in (None,443)):return
  except ValueError:return
  query=parse_qs(parts.query)
  if parts.path=='/problem':
   key=query.get('id',[''])[0]
   if re.fullmatch(r'[0-9]{1,12}',key):
    self.tasks=True
    marker=re.search(r'(?:(?<![0-9])([1-9][0-9]{0,2})[.)]\s*)?Тип\s*[0-9А-ЯA-Z.]+\s*№\s*$',self.tail,re.I)
    if marker:self.problem_links.append((int(marker[1]) if marker[1] else None,key))
    self.tail=''

  if parts.path!='/test' or query.get('id')!=[self.variant] or query.get('print')!=['true']:return
  preset=query.get('pdf',[''])[0]
  if preset in ('h','true','m','l'):self.pdf.setdefault(preset,url)
  elif not preset:self.tasks=True

def parse_variant_link(value):
 message='Вставь ссылку на вариант Решу ЕГЭ по физике, профильной математике, русскому или информатике (…/test?id=…)'
 try:
  url=urlsplit(str(value or '').strip())
  subject=(url.hostname or '').split('.')[0]
  ids=parse_qs(url.query).get('id',[])
  if (url.scheme=='https' and subject in VARIANT_SUBJECTS
      and url.hostname==subject+'.sdamgia.ru' and url.path=='/test'
      and url.port in (None,443) and url.username is None
      and len(ids)==1 and ids[0].isascii() and ids[0].isdigit() and len(ids[0])<=12):
   return subject,ids[0]
 except ValueError:
  pass
 raise ValueError(message)
class SiteRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,req,fp,code,msg,headers,newurl):
  u=urlsplit(newurl)
  if u.scheme!='https' or not (u.hostname=='sdamgia.ru' or (u.hostname or '').endswith('.sdamgia.ru')):raise ValueError('Сайт перенаправил запрос на неподдерживаемый адрес')
  return super().redirect_request(req,fp,code,msg,headers,newurl)
class ExamBrowser:
 def __init__(self,directory):
  self.root=Path(directory);self.lock=threading.RLock();self.cookie_file=self.root/'exam-session.cookies';self.cookies=http.cookiejar.LWPCookieJar(str(self.cookie_file));self.logged=False
  try:self.cookies.load(ignore_discard=True);self.cookies.clear_expired_cookies();self.logged=bool(list(self.cookies))
  except (OSError,http.cookiejar.LoadError):pass
  self.opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cookies),SiteRedirect())
 def fetch(self,url,data=None,timeout=60,variant=False,referer=None):
  headers={'User-Agent':f'Mozilla/5.0 Folio/{VERSION}','Accept-Encoding':'gzip','Accept':'application/json,application/pdf,text/html,*/*'}
  if referer:headers['Referer']=referer
  if data is not None:headers.update({'Content-Type':'application/json','Origin':'https://'+urlsplit(url).hostname,'Referer':'https://'+urlsplit(url).hostname+'/'})
  try:
   with self.opener.open(urllib.request.Request(url,data=data,headers=headers),timeout=timeout) as response:
    raw=response.read(31*1024**2)
    if len(raw)>=31*1024**2:raise ValueError('Документ больше 30 МБ')
    if response.headers.get('Content-Encoding')=='gzip':raw=gzip.decompress(raw)
    if variant and not raw.startswith(b'%PDF-') and re.match(r'^/(?:login|auth|signin)(?:/|$)',urlsplit(response.geturl()).path,re.I):
     raise ExamLoginRequired()
    return raw
  except urllib.error.HTTPError as e:
   with e:
    if variant and e.code in (401,403):
     error=html_access_error(e.read(128*1024))
     if error:raise error from None
     if e.code==401:raise ExamLoginRequired() from None
   raise ExamResponseError(e.code) from None
  except (urllib.error.URLError,TimeoutError):raise ValueError('Нет соединения с Решу ЕГЭ. Проверь интернет и повтори.') from None
 def status(self):return {'authenticated':self.logged}
 def start(self,p):
  if not isinstance(p,dict):raise ValueError('Нужны данные входа')
  subject,_=parse_variant_link(p.get('value'));user=str(p.get('user','')).strip();password=p.get('password','')
  if not user or not isinstance(password,str) or not password or len(user)>512 or len(password)>2048:raise ValueError('Введи логин и пароль')
  with self.lock:
   # Establish first-party anti-bot cookies, then use the site's own JSON login API.
   self.fetch(f'https://{subject}.sdamgia.ru/')
   raw=self.fetch(f'https://{subject}.sdamgia.ru/newapi/login',json.dumps({'user':user,'password':password,'guest':False}).encode())
   try:result=json.loads(raw)
   except (ValueError,UnicodeDecodeError):raise ValueError('Сайт запросил проверку браузера. Открой Решу ЕГЭ обычным браузером и импортируй скачанный PDF.') from None
   if result.get('status') not in (True,1):raise ValueError('Вход не выполнен. Проверь логин и пароль. Если сайт требует проверку, скачай PDF в браузере.')
   self.logged=True;self.cookies.save(ignore_discard=True,ignore_expires=True);self.cookie_file.chmod(0o600)
   return {'authenticated':True}
 def logout(self):
  with self.lock:self.cookies.clear();self.cookie_file.unlink(missing_ok=True);self.logged=False
  return {'authenticated':False}
 def problem_ids(self,p):
  subject=p.get('subject');value=str(p.get('variant',''))
  if subject not in SUBJECTS or not re.fullmatch(r'[0-9]{1,12}',value):raise ValueError('Неверный вариант')
  with self.lock:
   main=f'https://{subject}.sdamgia.ru/test?'+urlencode({'id':value})
   positions=self.variant_links(main,value).positions()
   if not positions:
    _,positions=self.variant_pdf(subject,value)
  if not any(row['id'] for row in positions):raise ValueError('Не удалось определить номера заданий. Проверь доступ к варианту.')
  if p.get('withPositions'):return positions
  return [row['id'] for row in positions if row['id']]

 def read_variant_pdf(self,url,variant,referer=None):
  raw=self.fetch(url,variant=True,referer=referer)
  if not raw.startswith(b'%PDF-'):
   error=html_access_error(raw)
   if error:raise error
   raise ExamPrintUnavailable()
  if shutil.which('pdftotext'):
   with tempfile.TemporaryDirectory() as tmp:
    path=Path(tmp)/'check.pdf';path.write_bytes(raw)
    result=subprocess.run(['pdftotext',str(path),'-'],capture_output=True,timeout=20)
    if result.returncode:raise ValueError('Не удалось прочитать PDF варианта. Попробуй скачать его в браузере.')
    text=result.stdout.decode('utf-8','replace')
  else:
   import io
   from pypdf import PdfReader
   text='\n'.join(page.extract_text() or '' for page in PdfReader(io.BytesIO(raw)).pages)
  from exam_answers import task_positions
  positions=task_positions(text,variant)
  error=access_error(text) if not positions else None
  if error:raise error
  return raw,positions

 def variant_links(self,url,variant,referer=None):
  page=self.fetch(url,variant=True,referer=referer)
  links=VariantLinks(url,variant)
  links.feed(page.decode('utf-8','replace'))
  if not links.tasks and not links.pdf:
   error=html_access_error(page)
   if error:raise error
  return links

 def complete_positions(self,positions,variant,main,main_links=None,print_links=None):
  if positions and all(row['id'] for row in positions):return positions
  try:
   if main_links is None:main_links=self.variant_links(main,variant)
  except ValueError:return positions
  sources=[print_links.positions() if print_links else [],main_links.positions()]
  for candidate in sources:
   if len(candidate)<len(positions) or sum(bool(row['id']) for row in candidate)<=sum(bool(row['id']) for row in positions):continue
   if any(row['id'] and row['id']!=candidate[i]['id'] for i,row in enumerate(positions)):continue
   return candidate
  return positions

 def variant_pdf(self,subject,variant,requested=None):
  main=f'https://{subject}.sdamgia.ru/test?'+urlencode({'id':variant})
  print_url=main+'&print=true'
  default_url=print_url+'&udiff=1&pdf=h&num=true&tt=&td='
  first_url=requested or default_url
  try:
   raw,positions=self.read_variant_pdf(first_url,variant)
  except (ExamLoginRequired,ExamPrintUnavailable,ExamResponseError) as first:
   if isinstance(first,ExamResponseError) and first.status not in (401,403):raise
   main_links=self.variant_links(main,variant)
   if not main_links.tasks:
    if isinstance(first,ExamLoginRequired):raise
    raise ExamPrintUnavailable()
   try:links=self.variant_links(print_url,variant,referer=main)
   except (ExamLoginRequired,ExamResponseError) as error:
    if isinstance(error,ExamResponseError) and error.status not in (401,403):raise
    raise ExamPrintUnavailable() from error
   for preset in ('h','true','m','l'):
    if preset not in links.pdf:continue
    try:raw,positions=self.read_variant_pdf(links.pdf[preset],variant,referer=print_url)
    except (ExamLoginRequired,ExamPrintUnavailable,ExamResponseError) as error:
     if isinstance(error,ExamResponseError) and error.status not in (401,403):raise
     continue
    return raw,self.complete_positions(positions,variant,main,main_links,links)
   raise ExamPrintUnavailable()
  return raw,self.complete_positions(positions,variant,main)

 def load(self,p):
  value=str(p.get('value') or '').strip().replace('\\&','&')
  subject,variant=parse_variant_link(value)
  url=urlsplit(value)
  params=parse_qs(url.query)
  requested=url._replace(fragment='').geturl() if params.get('print')==['true'] and params.get('pdf') in (['h'],['true'],['m'],['l']) else None
  with self.lock:raw,positions=self.variant_pdf(subject,variant,requested)
  result=pdf_pages(raw,f'{subject} · вариант {variant}')
  result.update(subject=subject,variant=variant,problems=[p['id'] for p in positions if p['id']],
                positions=[p['number'] for p in positions if p['id']],missing=[p['number'] for p in positions if not p['id']])
  return result
def parse_pages(value,total):
 import re
 text=str(value or '').strip().replace('–','-').replace('—','-')
 if not text or text.lower()=='all':return list(range(1,total+1))
 selected=set()
 for part in text.split(','):
  m=re.fullmatch(r'\s*(\d+)\s*(?:-\s*(\d+)\s*)?',part)
  if not m:raise ValueError('Страницы: например 1, 41-50, 52')
  first=int(m[1]);last=int(m[2] or m[1])
  if not 1<=first<=last<=total:raise ValueError(f'Укажи страницы от 1 до {total}, начало диапазона не больше конца')
  selected.update(range(first,last+1))
 return sorted(selected)
def pdf_pages(raw,title,selection=None,reader=None):
 if len(raw)>128*1024**2 or not raw.startswith(b'%PDF-'):raise ValueError('Нужен PDF до 128 МБ')
 from pypdf import PdfReader
 import io
 if reader is None:reader=PdfReader(io.BytesIO(raw))
 count=len(reader.pages)
 chosen=parse_pages(selection,count)
 if len(chosen)>200:raise ValueError('Выбрано больше 200 страниц. Укажи меньший диапазон.')
 sizes=[]
 for index in chosen:
  page=reader.pages[index-1]
  h=800*float(page.mediabox.height)/float(page.mediabox.width)
  if abs(h-800*297/210)<.01:h=800*297/210
  sizes.append({'w':800,'h':h})
 images=[]
 total_bytes=0
 def add_image(data):
  nonlocal total_bytes
  total_bytes+=len(data)
  if total_bytes>80*1024**2:raise ValueError('Слишком большой документ. Импортируй PDF по частям.')
  images.append('data:image/png;base64,'+base64.b64encode(data).decode())

 if shutil.which('pdftoppm'):
  with tempfile.TemporaryDirectory() as tmp:
   src=Path(tmp)/'input.pdf';src.write_bytes(raw)
   groups=[]
   for index in chosen:
    if groups and index==groups[-1][-1]+1:groups[-1].append(index)
    else:groups.append([index])
   for group in groups:
    prefix=Path(tmp)/('range-'+str(group[0])+'-page')
    result=subprocess.run(['pdftoppm','-scale-to','1500','-png','-f',str(group[0]),'-l',str(group[-1]),str(src),str(prefix)],capture_output=True,timeout=180)
    batch=sorted(Path(tmp).glob(prefix.name+'-*.png'),key=lambda p:int(p.stem.rsplit('-',1)[1]))
    if result.returncode or len(batch)!=len(group):raise ValueError('Не удалось прочитать выбранные страницы PDF')
    for file in batch:add_image(file.read_bytes())
 else:
  import pypdfium2 as pdfium
  # PDFium's API requires serial access across threads.
  with PDFIUM_LOCK, pdfium.PdfDocument(raw,password='') as document:
   for index in chosen:
    page=document[index-1]
    bitmap=None
    try:
     bitmap=page.render(scale=1500/max(page.get_size()))
     with io.BytesIO() as png:
      bitmap.to_pil().save(png,format='PNG')
      add_image(png.getvalue())
    finally:
     if bitmap is not None:bitmap.close()
     page.close()
 return {'title':title,'sizes':sizes,'sourcePages':chosen,'pages':images}
