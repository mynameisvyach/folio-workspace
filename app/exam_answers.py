"""Extract source answers, preserving task order and subject domain."""
import re,secrets,threading
from concurrent.futures import ThreadPoolExecutor,as_completed
from html.parser import HTMLParser
class ProblemParser(HTMLParser):
 def __init__(self):super().__init__(convert_charrefs=True);self.depth=0;self.active={};self.parts={'answer':[],'solution':[]}
 def handle_starttag(self,tag,attrs):
  pairs=dict(attrs);classes=' '.join(v for k,v in attrs if k=='class' and v).split()
  if tag=='div':
   self.depth+=1
   if 'answer' in classes:self.active['answer']=self.depth
   if 'solution' in classes or re.fullmatch(r'sol\d+',pairs.get('id','')):self.active['solution']=self.depth
  if tag in ('p','br','tr','li'):
   for k in self.active:self.parts[k].append('\n')
  if tag=='img' and pairs.get('alt'):
   for k in self.active:self.parts[k].append(' '+pairs['alt']+' ')
 def handle_endtag(self,tag):
  if tag=='div':
   for k in list(self.active):
    if self.active[k]==self.depth:del self.active[k]
   self.depth=max(0,self.depth-1)
 def handle_data(self,data):
  for k in self.active:self.parts[k].append(data)
 def result(self):
  clean=lambda s:re.sub(r'[ \t\r\f\v]+',' ',s.replace('\xad','').replace('\u2060','')).strip()
  answer=clean(''.join(self.parts['answer']));answer=re.sub(r'^Ответ\s*:\s*','',answer,flags=re.I)
  solution=clean(''.join(self.parts['solution']))
  if not answer:
   match=re.search(r'О\s*т\s*в\s*е\s*т\s*:\s*([^\n]+)',solution,re.I)
   if match:answer=match.group(1).strip().rstrip('.')
  return {'answer':answer or None,'solution':solution or None}
def task_positions(text,variant):
 tasks=re.split(r'^\s*(?:Ответы(?:\s+к\s+заданиям)?|Таблица\s+ответов|Ключи)(?:\s*:)?[ \t]*$',text,maxsplit=1,flags=re.I|re.M)[0]
 entries=[m for m in re.finditer(r'(?:(?<![\d])([1-9]\d{0,2})[.)]\s*(?:Тип\s*[\dА-ЯA-Z.]+\s*)?)?№\s*(\d{1,12})',tasks,re.I) if m[2]!=str(variant)]
 explicit={int(m[1]):m[2] for m in reversed(entries) if m[1]}
 out=dict(explicit)
 if not explicit:
  return [{'number':n,'id':key} for n,key in enumerate(dict.fromkeys(m[2] for m in entries),1)][:80]
 for index,m in enumerate(entries):
  if m[1]:continue
  before=next((int(e[1]) for e in reversed(entries[:index]) if e[1]),0)
  after=next((int(e[1]) for e in entries[index+1:] if e[1]),None)
  if after is not None and after-before==2 and before+1 not in out:out[before+1]=m[2]
 return [{'number':n,'id':out.get(n)} for n in range(1,min(max(out),80)+1)]

def ids_from_text(text,variant):
 return [task['id'] for task in task_positions(text,variant) if task['id']]

class AnswerJobs:
 def __init__(self,session):self.session=session;self.jobs={};self.lock=threading.Lock();self.images={};self.image_lock=threading.Lock()
 def start(self,p):
  from exam_runtime import SUBJECTS
  subject=p.get('subject');ids=p.get('ids')
  if subject not in SUBJECTS or not isinstance(ids,list) or not 0<len(ids)<=80 or any(not str(i).isdecimal() or len(str(i))>12 for i in ids):raise ValueError('Неверный список заданий')
  key=secrets.token_urlsafe(18);job={'done':False,'total':len(ids),'completed':0,'rows':[None]*len(ids)}
  with self.lock:
   if sum(not j['done'] and not j.get('cancelled') for j in self.jobs.values())>=2:raise ValueError('Дождись загрузки ответов для другого варианта')
   if len(self.jobs)>20:self.jobs={k:v for k,v in self.jobs.items() if not v['done']}
   self.jobs[key]=job
  def work(index,problem):
   if job.get('cancelled'):return index,None
   url=f'https://{subject}.sdamgia.ru/problem?id={problem}';row={'number':index+1,'id':str(problem),'url':url}
   try:
    raw=self.session.fetch(url,timeout=20);html=raw.decode('utf-8','replace');parser=ProblemParser();parser.feed(html);row.update(parser.result())
    from solution_html import SolutionHTML
    rich=SolutionHTML(subject,self.session.fetch,self.images,self.image_lock);rich.feed(html);row['solution_html']=rich.result() or None
    if not row['answer']:row['error']='Ответ не найден на странице источника'
   except Exception:row.update(answer=None,solution=None,error='Источник недоступен. Можно повторить загрузку.')
   return index,row
  def run():
   try:
    with ThreadPoolExecutor(max_workers=4) as pool:
     futures=[pool.submit(work,i,problem) for i,problem in enumerate(ids)]
     for future in as_completed(futures):
      i,row=future.result()
      with self.lock:job['rows'][i]=row;job['completed']+=1
   finally:
    with self.lock:job['done']=True
  threading.Thread(target=run,daemon=True).start();return {'job':key}
 def cancel(self,key):
  with self.lock:
   if key in self.jobs:self.jobs[key]['cancelled']=True
  return True
 def poll(self,payload):
  key=payload.get('job') if isinstance(payload,dict) else payload
  with self.lock:
   if key not in self.jobs:raise ValueError('Загрузка ответов не найдена')
   job=self.jobs[key]
   if isinstance(payload,dict):
    known=set(payload.get('known',[]))
    return {'done':job['done'],'completed':job['completed'],
            'updates':[[i,row] for i,row in enumerate(job['rows']) if row is not None and i not in known]}
   return {**job,'rows':list(job['rows'])}
