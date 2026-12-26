"""Keep source math/diagrams in a self-contained, inert solution fragment."""
import base64,re,threading,xml.etree.ElementTree as ET
from html import escape
from html.parser import HTMLParser
from urllib.parse import urljoin,urlsplit
ALLOWED={'p','div','span','b','strong','i','em','u','sub','sup','table','thead','tbody','tr','td','th','br','img','ul','ol','li','hr','math','mrow','mi','mn','mo','mfrac','msub','msup','msubsup','msqrt','mroot','mtext'}
VOID={'img','br','hr'}
def safe_svg(raw):
 root=ET.fromstring(raw);allowed={'svg','g','defs','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','use','symbol','clipPath','linearGradient','radialGradient','stop'}
 for parent in root.iter():
  for child in list(parent):
   if child.tag.split('}')[-1] not in allowed:parent.remove(child)
  for key,value in list(parent.attrib.items()):
   name=key.split('}')[-1]
   if name.lower().startswith('on') or name=='style' or (name=='href' and not value.startswith('#')) or ('url(' in value and not re.fullmatch(r'url\(#[\w.-]+\)',value)):del parent.attrib[key]
 if root.tag.split('}')[-1]!='svg':raise ValueError('Not SVG')
 return ET.tostring(root,encoding='utf-8')
class SolutionHTML(HTMLParser):
 def __init__(self,subject,fetch,cache,cache_lock):super().__init__(convert_charrefs=True);self.subject=subject;self.fetch=fetch;self.cache=cache;self.lock=cache_lock;self.depth=0;self.start=None;self.out=[];self.skip=0;self.images=0
 def image(self,src):
  url=urljoin(f'https://{self.subject}.sdamgia.ru/',src);u=urlsplit(url)
  if u.scheme!='https' or not(u.hostname=='sdamgia.ru' or (u.hostname or '').endswith('.sdamgia.ru')) or u.username or u.port not in(None,443):return None
  with self.lock:stored=self.cache.get(url)
  if stored:return stored
  if self.images>=40:return None
  self.images+=1
  try:
   raw=self.fetch(url,timeout=15)
   if len(raw)>2*1024**2:return None
   if raw.startswith(b'\x89PNG'):mime='image/png'
   elif raw.startswith(b'\xff\xd8'):mime='image/jpeg'
   elif raw[:6] in (b'GIF87a',b'GIF89a'):mime='image/gif'
   elif raw.startswith(b'RIFF') and raw[8:12]==b'WEBP':mime='image/webp'
   elif b'<svg' in raw[:500]:raw=safe_svg(raw);mime='image/svg+xml'
   else:return None
   stored='data:'+mime+';base64,'+base64.b64encode(raw).decode()
   with self.lock:
    if len(self.cache)<500:self.cache[url]=stored
   return stored
  except Exception:return None
 def handle_starttag(self,tag,attrs):
  a=dict(attrs);classes=' '.join(v for k,v in attrs if k=='class' and v).split()
  if tag=='div':
   self.depth+=1
   if self.start is None and ('solution' in classes or re.fullmatch(r'sol\d+',a.get('id',''))):self.start=self.depth;return
  if self.start is None:return
  if tag in ('script','style','iframe','object','embed'):self.skip+=1;return
  if self.skip or tag not in ALLOWED:return
  extras=''
  if tag=='img':
   src=self.image(a.get('src',''));alt=a.get('alt','').replace('\xad','')
   if not src:self.out.append('<span class="formula-fallback">'+escape(alt)+'</span>');return
   extras=' src="'+src+'" alt="'+escape(alt,quote=True)+'"'
   if 'tex' in classes:extras+=' class="source-formula"'
   vertical=re.search(r'vertical-align\s*:\s*(-?\d+(?:\.\d+)?(?:pt|px|em))',a.get('style',''))
   if vertical:extras+=' style="vertical-align:'+vertical.group(1)+'"'
  if tag in ('td','th'):
   for k in ('colspan','rowspan'):
    if re.fullmatch(r'\d{1,2}',a.get(k,'')):extras+=' '+k+'="'+a[k]+'"'
  self.out.append('<'+tag+extras+'>')
 def handle_endtag(self,tag):
  if self.start is not None:
   if tag in ('script','style','iframe','object','embed') and self.skip:self.skip-=1
   elif not self.skip:
    if tag=='div' and self.depth==self.start:self.start=None
    elif tag in ALLOWED and tag not in VOID:self.out.append('</'+tag+'>')
  if tag=='div':self.depth=max(0,self.depth-1)
 def handle_data(self,data):
  if self.start is not None and not self.skip:self.out.append(escape(data.replace('\xad','')))
 def result(self):return ''.join(self.out)
