"""Standard paginated vector PDF, with an editable board embedded as an attachment."""
import base64,io,json,math,re,sys
from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from pypdf import PdfReader,PdfWriter
from pypdf.generic import ArrayObject,DictionaryObject,NameObject,TextStringObject

FONT_DIR = (Path(sys._MEIPASS) / 'fonts' if getattr(sys, 'frozen', False)
            else Path(__file__).resolve().parents[1] / 'build' / 'fonts')
if not FONT_DIR.is_dir():
 FONT_DIR = Path('/usr/share/fonts/truetype/dejavu')

FONTS={
 (False,False):('Folio','DejaVuSans'),
 (True,False):('FolioBold','DejaVuSans-Bold'),
 (False,True):('FolioItalic','DejaVuSans-Oblique'),
 (True,True):('FolioBoldItalic','DejaVuSans-BoldOblique'),
}
BOARD_ATTACHMENT='folio-board.json'
GRID_LIMIT=500
def board_page_size(layout):
 size=(800,800*297/210)
 return size[::-1] if layout.get('orientation')=='landscape' else size

def paper_cells(layout,key):
 cells=layout.get(key,[])
 if not isinstance(cells,list):raise ValueError('Неверные координаты листов')
 result=set()
 for cell in cells:
  if not isinstance(cell,list) or len(cell)!=2 or any(type(v) is not int or abs(v)>GRID_LIMIT for v in cell):raise ValueError('Неверные координаты листа')
  result.add(tuple(cell))
 if len(cells)!=len(result):raise ValueError('Повторяющийся лист')
 return result

LAYERS={
 '/FolioPaper':'Разметка',
 '/FolioPages':'Страницы PDF',
 '/FolioImages':'Изображения',
 '/FolioInk':'Перо',
 '/FolioMarker':'Текстовыделитель',
 '/FolioShapes':'Линии и фигуры',
 '/FolioArrows':'Стрелки',
 '/FolioText':'Текст',
 '/FolioFormula':'Формулы',
}

def item_layer(item,source_pages):
 kind=item['type']
 if item.get('latex'):return '/FolioFormula'
 if item.get('pdfRole')=='arrow' or kind=='arrow':return '/FolioArrows'
 if kind=='image':return '/FolioPages' if item.get('id') in source_pages else '/FolioImages'
 if kind=='text':return '/FolioText'
 if kind=='stroke' and not item.get('linear'):return '/FolioMarker' if item.get('opacity',1)<1 else '/FolioInk'
 return '/FolioShapes'

def text_font(o):
 return FONTS[bool(o.get('bold')),bool(o.get('italic'))][0]

def attach_layers(writer,used_layers):
 layers=DictionaryObject()
 for key,title in LAYERS.items():
  if key in used_layers:
   group=DictionaryObject({NameObject('/Type'):NameObject('/OCG'),NameObject('/Name'):TextStringObject(title)})
   layers[NameObject(key)]=writer._add_object(group)
 groups=ArrayObject(list(layers.values()))
 writer.root_object[NameObject('/OCProperties')]=DictionaryObject({
  NameObject('/OCGs'):groups,
  NameObject('/D'):DictionaryObject({NameObject('/Order'):groups,NameObject('/ON'):groups}),
 })
 for page in writer.pages:
  page['/Resources'][NameObject('/Properties')]=layers

def begin_layer(c,name,used_layers):
 used_layers.add(name)
 c.addLiteral('/OC '+name+' BDC')

IDENTITY=[1,0,0,1,0,0]
def bbox(o):
 if o.get('type') in ('stroke','polyline'):
  pts=o.get('points') or [[0,0]];x0=min(p[0] for p in pts);y0=min(p[1] for p in pts);x1=max(p[0] for p in pts);y1=max(p[1] for p in pts)
 elif o.get('type')=='text':
  x0=o.get('x',0);y1=o.get('y',0);size=o.get('size',24);lines=str(o.get('text','')).split('\n');x1=x0+max((pdfmetrics.stringWidth(line,text_font(o),size) if text_font(o) in pdfmetrics.getRegisteredFontNames() else len(line)*size for line in lines),default=size);y0=y1-size;y1+=max(0,len(lines)-1)*size*1.3+size*.25
 else:
  x=o.get('x',0);y=o.get('y',0);w=o.get('w',0);h=o.get('h',0);x0=min(x,x+w);x1=max(x,x+w);y0=min(y,y+h);y1=max(y,y+h)
 a,b,c,d,e,f=o.get('matrix',IDENTITY);pts=[(a*x+c*y+e,b*x+d*y+f) for x,y in [(x0,y0),(x1,y0),(x1,y1),(x0,y1)]];pad=o.get('width',3)*(4 if o['type']=='arrow' else .5)*max(math.hypot(a,b),math.hypot(c,d)) if o['type'] not in ('image','text') else 0
 return [min(x for x,y in pts)-pad,min(y for x,y in pts)-pad,max(x for x,y in pts)+pad,max(y for x,y in pts)+pad]
def validate(doc,asset_refs=False,composed=False):
 if not isinstance(doc,dict) or not isinstance(doc.get('items'),list) or len(doc['items'])>200000:raise ValueError('Неверная доска')
 if doc.get('kind') not in (None,'notes'):raise ValueError('Неверный тип доски')
 if doc.get('kind')=='notes':
  notes=doc.get('notes')
  if not isinstance(notes,list) or len(notes)>1000 or doc['items']:raise ValueError('Неверная доска заметок')
  note_ids=set();titles=set()
  for note in notes:
   if not isinstance(note,dict) or not isinstance(note.get('id'),str) or not note['id'] or note['id'] in note_ids:raise ValueError('Неверная заметка')
   title=note.get('title');text=note.get('text')
   if not isinstance(title,str) or not title.strip() or len(title)>100 or re.search(r'[\[\]\r\n]',title) or title.strip().lower() in titles or not isinstance(text,str) or len(text)>20000:
    raise ValueError('Неверное название или текст заметки')
   note_ids.add(note['id']);titles.add(title.strip().lower())
   position=note.get('graphPosition')
   if position is not None and (not isinstance(position,dict) or not isinstance(position.get('root'),str) or
    any(type(position.get(axis)) not in (int,float) or not math.isfinite(position[axis]) or abs(position[axis])>1e6 for axis in ('x','y'))):
    raise ValueError('Неверные координаты заметки')
   positions=note.get('graphPositions')
   if positions is not None and (not isinstance(positions,dict) or len(positions)>1000 or
    any(not isinstance(point,dict) or any(type(point.get(axis)) not in (int,float) or
     not math.isfinite(point[axis]) or abs(point[axis])>1e6 for axis in ('x','y')) for point in positions.values())):
    raise ValueError('Неверные позиции заметки на графе')
  if doc.get('graphRoot') is not None and (not isinstance(doc['graphRoot'],str) or doc['graphRoot'] not in note_ids):
   raise ValueError('Неверная центральная заметка')
 view=doc.get('view')
 if view is not None and (not isinstance(view,dict) or any(type(view.get(k)) not in (int,float) or not math.isfinite(view[k]) for k in ('x','y','z')) or view['z']<=0):raise ValueError('Неверный масштаб доски')
 layout=doc.get('layout')
 if layout is not None:
  if not isinstance(layout,dict) or layout.get('type') not in ('infinite','grid','fixed'):raise ValueError('Неверный тип доски')
  if layout.get('pageFlow') not in (None,'grid','column'):raise ValueError('Неверная раскладка страниц')
  if layout['type']!='infinite':
   area=layout.get('bounds',{})
   if not isinstance(area,dict) or any(type(area.get(k)) not in (int,float) or not math.isfinite(area[k]) or abs(area[k])>1e9 for k in ('x','y','w','h')) or area['w']<=0 or area['h']<=0:raise ValueError('Неверные границы доски')
  extra=paper_cells(layout,'extraPages');removed=paper_cells(layout,'removedPages')
  if extra or removed:
   if layout['type']=='infinite' or extra&removed:raise ValueError('Неверная раскладка листов')
   w,h=board_page_size(layout)
   cols,rows=math.ceil(area['w']/w-1e-7),math.ceil(area['h']/h-1e-7)
   def inside(cell):
    col,row=cell
    return 0<=col<cols and 0<=row<rows
   if any(inside(cell) for cell in extra):raise ValueError('Повторяющийся лист')
   if extra and cols*rows+len(extra)-sum(map(inside,removed))>GRID_LIMIT:raise ValueError('Слишком много листов А4')
 raw=json.dumps(doc,ensure_ascii=False,allow_nan=False).encode()
 if len(raw)>150*1024**2:raise ValueError('Доска больше 150 МБ. Раздели её на несколько документов.')
 ids=set()
 for o in doc['items']:
  if not isinstance(o,dict):raise ValueError('Неверный объект')
  if 'id' in o:
   if not isinstance(o['id'],str) or not o['id'] or o['id'] in ids:raise ValueError('Неверный или повторяющийся ID объекта')
   ids.add(o['id'])
  elif asset_refs:raise ValueError('Нет ID объекта')
  if o.get('type') not in ('stroke','line','arrow','rect','ellipse','text','image') and not (composed and o.get('type')=='polyline'):raise ValueError('Неизвестный объект')
  if 'matrix' in o and (len(o['matrix'])!=6 or any(not isinstance(x,(int,float)) or not math.isfinite(x) for x in o['matrix'])):raise ValueError('Неверная трансформация')
  if 'latex' in o and (o['type']!='image' or not isinstance(o['latex'],str) or not 0<len(o['latex'])<=4000):raise ValueError('Неверная формула')
  if o.get('type')=='image' and not (asset_refs and o.get('asset')):
   if not isinstance(o.get('src'),str) or not re.match(r'^data:image/(png|jpeg|webp);base64,',o['src']):raise ValueError('Неверное изображение')
  for key in ('x','y','w','h','width','size','opacity'):
   if key in o and (type(o[key]) not in (int,float) or not math.isfinite(o[key])):raise ValueError('Неверные координаты или размер объекта')
  if 'width' in o and not 0<o['width']<=1000:raise ValueError('Неверная толщина')
  if 'size' in o and not 0<o['size']<=10000:raise ValueError('Неверный размер текста')
  if o['type']=='text' and any(key in o and type(o[key]) is not bool for key in ('bold','italic','underline')):raise ValueError('Неверный стиль текста')
  if 'markdown' in o and (o['type']!='text' or type(o['markdown']) is not bool or not isinstance(o.get('text'),str) or len(o['text'])>20000):
   raise ValueError('Неверный формат текста')
  if 'frozen' in o and type(o['frozen']) is not bool:raise ValueError('Неверная блокировка объекта')
  if 'pdfPage' in o and (o['type']!='image' or type(o['pdfPage']) is not bool):raise ValueError('Неверный слой страницы PDF')
  if 'linear' in o and (o['type']!='stroke' or type(o['linear']) is not bool):raise ValueError('Неверный формат штриха')
  if 'polyline' in o and (o['type']!='stroke' or not o.get('linear') or type(o['polyline']) is not bool):
   raise ValueError('Неверный формат ломаной')
  if 'frame' in o and (o['type'] not in ('rect','ellipse','text','image','stroke','line') or o['frame'] not in ('rect','round','ellipse','diamond')):
   raise ValueError('Неверная обводка')
  if 'connection' in o:
   link=o['connection']
   if o['type']!='arrow' or not isinstance(link,dict) or link.get('route') not in ('auto','manual','straight','elbow','curve') or link.get('head') not in ('start','end','both','none'):
    raise ValueError('Неверная стрелка')
   if any(link.get(key) not in (None,'top','right','bottom','left') for key in ('fromSide','toSide')):
    raise ValueError('Неверная сторона крепления')
   bend=link.get('bend',0)
   if type(bend) is not int or not -80<=bend<=80:raise ValueError('Неверный изгиб стрелки')
   if link['route']=='manual':
    via=link.get('via')
    if not isinstance(via,list) or len(via)!=2 or any(type(v) not in (int,float) or not -8<=v<=8 for v in via):
     raise ValueError('Неверная точка ручного изгиба')
   if any(link.get(key) is not None and not isinstance(link[key],str) for key in ('from','to')) or not isinstance(link.get('label',''),str) or len(link.get('label',''))>100 or type(link.get('dashed',False)) is not bool:
    raise ValueError('Неверные свойства стрелки')
  if composed:
   if 'pdfRole' in o and o['pdfRole']!='arrow':raise ValueError('Неверный слой PDF')
   for flag in ('filled','dashed'):
    if flag in o and type(o[flag]) is not bool:raise ValueError('Неверный стиль линии')
   if 'radius' in o and (type(o['radius']) not in (int,float) or not math.isfinite(o['radius']) or not 0<=o['radius']<=10000):
    raise ValueError('Неверное скругление')
  if 'opacity' in o and not 0<=o['opacity']<=1:raise ValueError('Неверная прозрачность')
  if 'color' in o and not re.fullmatch(r'#[0-9a-fA-F]{6}',o['color']):raise ValueError('Неверный цвет')
  if o['type'] in ('stroke','polyline'):
   pts=o.get('points')
   if not isinstance(pts,list) or not pts or len(pts)>1000000 or any(not isinstance(p,list) or len(p)!=2 or any(type(v) not in (int,float) or not math.isfinite(v) for v in p) for p in pts):raise ValueError('Неверные точки линии')
  bounds=bbox(o)
  if any(not math.isfinite(x) or abs(x)>1e9 for x in bounds):raise ValueError('Объект слишком далеко от начала доски')
 return raw
def render_item(c,o):
 c.saveState();c.transform(*o.get('matrix',IDENTITY));c.setStrokeColor(o.get('color','#151515'));c.setFillColor(o.get('color','#151515'));c.setLineWidth(o.get('width',3));c.setLineCap(1);c.setLineJoin(1);c.setStrokeAlpha(o.get('opacity',1));c.setFillAlpha(o.get('opacity',1));kind=o['type'];x=o.get('x',0);y=o.get('y',0);w=o.get('w',0);h=o.get('h',0)
 if kind=='stroke':
  pts=o.get('points') or [[0,0]];p=c.beginPath();p.moveTo(*pts[0])
  if o.get('linear'):
   for point in pts[1:-1]:p.lineTo(*point)
  else:
   for i in range(1,len(pts)-1):
    prev=pts[i-1] if i==1 else [(pts[i-1][0]+pts[i][0])/2,(pts[i-1][1]+pts[i][1])/2];control=pts[i];end=[(pts[i][0]+pts[i+1][0])/2,(pts[i][1]+pts[i+1][1])/2]
    p.curveTo(prev[0]+2/3*(control[0]-prev[0]),prev[1]+2/3*(control[1]-prev[1]),end[0]+2/3*(control[0]-end[0]),end[1]+2/3*(control[1]-end[1]),*end)
  if len(pts)>1:p.lineTo(*pts[-1])
  if len(pts)==1:p.lineTo(pts[0][0]+.01,pts[0][1])
  c.drawPath(p)
 elif kind=='polyline':
  pts=o['points'];p=c.beginPath();p.moveTo(*pts[0])
  for point in pts[1:]:p.lineTo(*point)
  if o.get('filled'):
   p.close();c.drawPath(p,fill=1,stroke=0)
  else:
   if o.get('dashed'):
    width=o.get('width',3);c.setDash([width*4,width*3])
   c.drawPath(p)
 elif kind in ('line','arrow'):
  c.line(x,y,x+w,y+h)
  if kind=='arrow':
   angle=math.atan2(h,w);length=max(9,o.get('width',3)*4);p=c.beginPath();p.moveTo(x+w,y+h)
   for a in (angle+2.65,angle-2.65):p.lineTo(x+w+math.cos(a)*length,y+h+math.sin(a)*length)
   p.close();c.drawPath(p,fill=1,stroke=0)
 elif kind=='rect':
  if o.get('radius'):c.roundRect(min(x,x+w),min(y,y+h),abs(w),abs(h),o['radius'],stroke=1,fill=0)
  else:c.rect(min(x,x+w),min(y,y+h),abs(w),abs(h),stroke=1,fill=0)
 elif kind=='ellipse':c.ellipse(min(x,x+w),min(y,y+h),max(x,x+w),max(y,y+h),stroke=1,fill=0)
 elif kind=='text':
  size=o.get('size',24);font=text_font(o)
  c.translate(x,y);c.scale(1,-1);c.setFont(font,size)
  for i,line in enumerate(str(o.get('text','')).split('\n')):
   baseline=-i*size*1.3
   c.drawString(0,baseline,line)
   if o.get('underline') and line:
    c.setLineWidth(size*.055)
    c.line(0,baseline-size*.13,pdfmetrics.stringWidth(line,font,size),baseline-size*.13)
 elif kind=='image':
  c.translate(x,y+h);c.scale(1,-1);c.drawImage(ImageReader(io.BytesIO(base64.b64decode(o['src'].split(',',1)[1]))),0,0,w,h,mask='auto')
 c.restoreState()
def line_crosses_tile(o,left,top,right,bottom):
 x,y=o.get('x',0),o.get('y',0)
 a,b,c,d,e,f=o.get('matrix',IDENTITY)
 w,h=o.get('w',0),o.get('h',0)
 sx,sy=a*x+c*y+e,b*x+d*y+f
 dx,dy=a*w+c*h,b*w+d*h
 margin=o.get('width',3)*(4 if o['type']=='arrow' else .5)*max(math.hypot(a,b),math.hypot(c,d))
 first,last=0,1
 for start,delta,lo,hi in ((sx,dx,left-margin,right+margin),(sy,dy,top-margin,bottom+margin)):
  if not delta:
   if not lo<=start<=hi:return False
   continue
  u,v=sorted(((lo-start)/delta,(hi-start)/delta))
  first,last=max(first,u),min(last,v)
  if first>last:return False
 return True

def export_pdf(doc,parts=None,*,print_on_open=False):
 raw=validate(doc)
 page_count=(doc.get('pdf') or {}).get('pages',0)
 images=[item for item in doc['items'] if item['type']=='image' and item.get('locked') and not item.get('latex')]
 source_pages=([item for item in images if item.get('pdfPage')] if any('pdfPage' in item for item in images)
  else images[:page_count]) if type(page_count) is int and page_count>0 else []
 source_ids={item.get('id') for item in source_pages if item.get('id')}
 if parts is not None:
  if not isinstance(parts,list):raise ValueError('Неверные данные для экспорта')
  originals={item['id']:item for item in doc['items'] if 'id' in item}
  parts=[originals.get(part) if isinstance(part,str) else part for part in parts]
  validate({'items':parts},composed=True)
 for name,file in FONTS.values():
  if name not in pdfmetrics.getRegisteredFontNames():
   pdfmetrics.registerFont(TTFont(name,str(FONT_DIR/(file+'.ttf'))))
 layout=doc.get('layout') or {};area=layout.get('bounds') if layout.get('type') in ('fixed','grid') else None
 unit_w,unit_h=board_page_size(layout)
 pw,ph=595.27559,841.88976
 if layout.get('orientation')=='landscape':pw,ph=ph,pw
 extra={tuple(cell) for cell in layout.get('extraPages',[])}
 removed={tuple(cell) for cell in layout.get('removedPages',[])}
 tiles={cell:[] for cell in extra}
 ox,oy=(area['x'],area['y']) if extra or removed else (0,0)
 def tile_rect(x,y):
  left,top=ox+x*unit_w,oy+y*unit_h
  return left,top,left+unit_w,top+unit_h
 def add_item(cell,o,bounds):
  if o['type'] not in ('line','arrow') or line_crosses_tile(o,*bounds):
   tiles.setdefault(cell,[]).append(o)
 page_objects={id(item) for item in source_pages}
 items=source_pages+[item for item in doc['items'] if id(item) not in page_objects] if parts is None else parts
 for o in items:
  x0,y0,x1,y1=bbox(o)
  for cell in extra:
   left,top,right,bottom=tile_rect(*cell)
   if x0<right and x1>left and y0<bottom and y1>top:add_item(cell,o,(left,top,right,bottom))
  if area:
   x0=max(x0,area['x']);y0=max(y0,area['y']);x1=min(x1,area['x']+area['w']);y1=min(y1,area['y']+area['h'])
   if x1<=x0 or y1<=y0:continue
  ix0=math.floor((x0-ox)/unit_w);ix1=math.floor((x1-ox-.00001)/unit_w)
  iy0=math.floor((y0-oy)/unit_h);iy1=math.floor((y1-oy-.00001)/unit_h)
  if (ix1-ix0+1)*(iy1-iy0+1)>GRID_LIMIT:raise ValueError('Экспорт превысит 500 страниц A4. Раздели доску.')
  for y in range(iy0,max(iy0,iy1)+1):
   for x in range(ix0,max(ix0,ix1)+1):
    if (x,y) not in removed:add_item((x,y),o,tile_rect(x,y))
  if len(tiles)>GRID_LIMIT:raise ValueError('Экспорт превысит 500 страниц A4. Раздели доску.')
 if not tiles:raise ValueError('Доска пустая — нет данных для экспорта')
 buf=io.BytesIO();c=canvas.Canvas(buf,pagesize=(pw,ph),pageCompression=1);c.setTitle(doc.get('title','Folio'))
 used_layers=set()
 for ix,iy in sorted(tiles,key=lambda p:(p[1],p[0])):
  left,top,right,bottom=tile_rect(ix,iy)
  c.saveState();c.translate(0,ph);c.scale(pw/unit_w,-pw/unit_w);c.translate(-left,-top)
  if area and (ix,iy) not in extra:
   clip=c.beginPath();clip.rect(area['x'],area['y'],area['w'],area['h']);c.clipPath(clip,stroke=0)
  bg=doc.get('background','grid')
  if bg in ('grid','dots'):
   begin_layer(c,'/FolioPaper',used_layers)
   c.setStrokeColor('#e4e8ef');c.setFillColor('#d6dde7');c.setLineWidth(.4);step=32 if bg=='grid' else 24
   for x in range(math.floor(left/step)*step,math.ceil(right)+1,step):
    if bg=='grid':c.line(x,top,x,bottom)
    else:
     for y in range(math.floor(top/step)*step,math.ceil(bottom),step):c.circle(x,y,.7,fill=1,stroke=0)
   if bg=='grid':
    for y in range(math.floor(top/step)*step,math.ceil(bottom)+1,step):c.line(left,y,right,y)
   c.addLiteral('EMC')
  active=None
  for o in tiles[ix,iy]:
   layer=item_layer(o,source_ids)
   if layer!=active:
    if active:c.addLiteral('EMC')
    begin_layer(c,layer,used_layers)
    active=layer
   render_item(c,o)
  if active:c.addLiteral('EMC')
  c.restoreState();c.showPage()
 c.save()
 reader=PdfReader(io.BytesIO(buf.getvalue()))
 writer=PdfWriter()
 writer.append_pages_from_reader(reader)
 writer.pdf_header='%PDF-1.5'
 attach_layers(writer,used_layers)
 writer.add_metadata({'/Title':doc.get('title','Folio'),'/Creator':'Folio','/FolioBoard':'2'})
 writer.add_attachment(BOARD_ATTACHMENT,raw)
 if print_on_open:
  writer.root_object[NameObject('/OpenAction')]=DictionaryObject({
   NameObject('/S'):NameObject('/Named'),
   NameObject('/N'):NameObject('/Print'),
  })
 out=io.BytesIO()
 writer.write(out)
 return out.getvalue()

def embedded_board(raw,reader=None):
 if reader is None:reader=PdfReader(io.BytesIO(raw))
 for content in reader.attachments.get(BOARD_ATTACHMENT,()):
  if len(content)>150*1024**2:raise ValueError('Вложенная доска больше 150 МБ')
  doc=json.loads(content);validate(doc);return doc
 return None
