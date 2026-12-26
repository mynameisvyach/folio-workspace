import sys,io,copy,base64
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'app'))
from board_pdf import export_pdf,embedded_board,validate
from pypdf import PdfReader
from PIL import Image
W=800;H=W*297/210
item={'id':'note','type':'text','x':60,'y':100,'text':'Folio — Проверка А4','size':24,'color':'#151515'}
doc={'id':'qa','title':'Проверка доски','items':[item], 'background':'white','layout':{'type':'grid','cols':5,'rows':4,'showPages':True,'bounds':{'x':0,'y':0,'w':W*5,'h':H*4}},'readOnly':True}
raw=export_pdf(doc);pdf=PdfReader(io.BytesIO(raw));assert len(pdf.pages)==1
assert abs(float(pdf.pages[0].mediabox.width)-595.27559)<.01
assert abs(float(pdf.pages[0].mediabox.height)-841.88976)<.01
assert embedded_board(raw)==doc
assert pdf.metadata['/Creator']=='Folio' and pdf.metadata['/FolioBoard']=='2'
assert list(pdf.attachments)==['folio-board.json']
assert '/OCProperties' in pdf.trailer['/Root']
# Sparse occupied pages do not export the empty pages between them.
d=copy.deepcopy(doc);d['layout']={'type':'infinite','showPages':True};d['items'].append({**item,'id':'far','x':W*4+60,'y':H*3+100});assert len(PdfReader(io.BytesIO(export_pdf(d))).pages)==2
# Stroke width crossing a finite edge is clipped, not exported as a stray page.
d=copy.deepcopy(doc);d['layout']={'type':'fixed','bounds':{'x':0,'y':0,'w':W,'h':H},'showPages':True};d['items']=[{'id':'edge','type':'stroke','points':[[0,0],[50,50]],'width':3}];assert len(PdfReader(io.BytesIO(export_pdf(d))).pages)==1
# Grid and dots stay below the imported page, while annotations stay above it.
png=io.BytesIO();Image.new('RGB',(8,8),'white').save(png,format='PNG')
page={'id':'scan','type':'image','x':0,'y':0,'w':W,'h':H,'locked':True,'src':'data:image/png;base64,'+base64.b64encode(png.getvalue()).decode()}
for background in ('grid','dots'):
 d['background']=background;d['items']=[page,{**item,'color':'#ff0000'}]
 stream=PdfReader(io.BytesIO(export_pdf(d))).pages[0].get_contents().get_data()
 assert stream.index(b' Do')<stream.index(b'1 0 0 rg')
 assert b' l ' not in stream.split(b' Do',1)[1] and b' c ' not in stream.split(b' Do',1)[1]
# A picture touching the outside edge must not produce a blank trailing page.
d['background']='white';d['items']=[item,{**page,'x':W}]
assert len(PdfReader(io.BytesIO(export_pdf(d))).pages)==1
# Adjacent sheets are normal A4 PDF pages, including explicitly added blank sheets.
for landscape in (False,True):
 w,h=(H,W) if landscape else (W,H)
 d=copy.deepcopy(doc)
 d['layout']={'type':'fixed','orientation':'landscape' if landscape else 'portrait',
  'bounds':{'x':w,'y':h,'w':w,'h':h},'extraPages':[[1,0],[0,1]]}
 d['items']=[{**item,'x':w+100,'y':h+100,'text':'Base'},
  {**item,'id':'annex','x':2*w+100,'y':h+100,'text':'Annex'},
  {**item,'id':'outside','x':2*w+100,'y':2*h+100,'text':'Outside'}]
 extra_pdf=export_pdf(d)
 pages=PdfReader(io.BytesIO(extra_pdf)).pages
 assert len(pages)==3 and [p.extract_text().strip() for p in pages]==['Base','Annex','']
 assert all(abs(float(p.mediabox.width)-(841.89 if landscape else 595.28))<.01 for p in pages)
 assert embedded_board(extra_pdf)==d
# Invalid layouts and empty exports are rejected clearly.
for bad in ({'type':'bogus'},{'type':'fixed','bounds':{'x':0,'y':0,'w':-1,'h':H}}):
 d=copy.deepcopy(doc);d['layout']=bad
 try:validate(d)
 except ValueError:pass
 else:raise AssertionError('invalid layout accepted')
d=copy.deepcopy(doc);d['items']=[]
try:export_pdf(d)
except ValueError as e:assert 'пустая' in str(e)
else:raise AssertionError('empty PDF exported')
out=Path(__file__).resolve().parents[1]/'tmp/pdfs';out.mkdir(parents=True,exist_ok=True);(out/'board-layout-qa.pdf').write_bytes(raw)
print('PASS PDF: A4, occupied pages only, finite clipping, editable layout/lock roundtrip, invalid data')
