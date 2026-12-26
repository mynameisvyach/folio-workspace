"""Folio adapter to the unmodified official Anki collection/scheduler."""
import sys,json,time,uuid,base64,tempfile,hashlib,re,math,sqlite3,os,shutil
from contextlib import closing,contextmanager
from html import unescape
from copy import deepcopy
from datetime import datetime
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parent/'anki_vendor'))
from anki.collection import Collection,ExportAnkiPackageOptions,DeckIdLimit
from anki.import_export_pb2 import ImportAnkiPackageRequest,ImportAnkiPackageOptions
from anki.scheduler.v3 import CardAnswer
from anki.cards import FSRSMemoryState
from anki.deck_config_pb2 import DeckConfig
from google.protobuf.json_format import MessageToDict
def field_for_anki(value):
 value=re.sub(r'<span\b[^>]*data-latex="([^"]*)"[^>]*>.*?</span>',lambda m:r'\('+unescape(m[1])+r'\)',value,flags=re.S)
 value=re.sub(r'<audio\b[^>]*src="/media/([^"/]+)"[^>]*>.*?</audio>',r'[sound:\1]',value,flags=re.S)
 return value.replace('src="/media/','src="')
class Core:
 def __init__(self,root):
  self.root=Path(root);self.col=Collection(str(self.root/'collection.anki2'));self.pending={};self.sessions={}
  self.mapfile=self.root/'anki-map.json'
  try:self.mapping=json.loads(self.mapfile.read_text())
  except FileNotFoundError:self.mapping={'decks':{},'notes':{},'cards':{}}
  self.col.set_config('fsrs',True);self.end_filtered()
  for deck in self.col.decks.all_names_and_ids():
   if deck.name.startswith('Folio review ') and self.col.decks.is_filtered(deck.id):
    self.col.sched.empty_filtered_deck(deck.id)
    self.col.decks.remove([deck.id])
 def save_map(self):
  temp=self.mapfile.with_suffix('.tmp')
  with temp.open('w') as handle:
   json.dump(self.mapping,handle)
   handle.flush();os.fsync(handle.fileno())
  temp.replace(self.mapfile)
  self.sync_directory(self.root)
 @staticmethod
 def recover(root, committed=None):
  journal=root/'cards-transaction'
  if not journal.exists():return
  manifest=json.loads((journal/'manifest.json').read_text())
  if manifest['id']!=committed:
   for name in manifest['files']:
    target=root/name
    for suffix in ('-wal','-shm'):
     Path(str(target)+suffix).unlink(missing_ok=True)
    if (journal/name).is_file():
     tmp=target.with_suffix('.restore')
     shutil.copyfile(journal/name,tmp)
     with tmp.open('r+b') as handle:os.fsync(handle.fileno())
     tmp.replace(target)
    else:target.unlink(missing_ok=True)
   if manifest['media']:
    folder=root/'collection.media'
    folder.mkdir(exist_ok=True)
    backup=journal/'media'
    for path in folder.iterdir():
     if path.is_file() and not (backup/path.name).exists():path.unlink()
    for path in backup.iterdir():shutil.copy2(path,folder/path.name)
  Core.sync_directory(root)
  done=root/'cards-transaction-done'
  if done.exists():shutil.rmtree(done)
  journal.replace(done)
  Core.sync_directory(root)
  shutil.rmtree(done)

 @contextmanager
 def rollback_on_error(self, committed=lambda:None, media=False):
  journal=self.root/'cards-transaction'
  tx=uuid.uuid4().hex
  files=['collection.anki2','anki-map.json']
  if media:files.append('collection.media.db2')
  with tempfile.TemporaryDirectory(dir=self.root) as folder:
   stage=Path(folder)/'journal';stage.mkdir()
   self.col.close()
   try:
    with closing(sqlite3.connect(self.root/'collection.anki2')) as source, closing(sqlite3.connect(stage/'collection.anki2')) as target:
     source.backup(target)
    if self.mapfile.exists():shutil.copyfile(self.mapfile,stage/self.mapfile.name)
    if media:
     for name in files[2:]:
      if (self.root/name).exists():
       with closing(sqlite3.connect(self.root/name)) as source, closing(sqlite3.connect(stage/name)) as target:source.backup(target)
     shutil.copytree(self.root/'collection.media',stage/'media',dirs_exist_ok=True)
    (stage/'manifest.json').write_text(json.dumps({'id':tx,'files':files,'media':media}))
    for file in stage.rglob('*'):
     if file.is_file():
      with file.open('r+b') as handle:os.fsync(handle.fileno())
    self.sync_directory(stage)
    stage.replace(journal)
    self.sync_directory(self.root)
   finally:self.col.reopen()
   mapping=deepcopy(self.mapping)
   sessions={key:{**value,'pending':None,'undo':[]} for key,value in self.sessions.items()}
   try:
    yield tx
   except Exception:
    self.col.close()
    try:self.recover(self.root,committed())
    finally:self.col.reopen()
    self.mapping=mapping
    self.pending.clear()
    self.sessions=sessions
    raise
   else:
    if committed()==tx or committed() is None:self.recover(self.root,tx)
    else:raise RuntimeError('Не удалось подтвердить сохранение карточек')

 @staticmethod
 def sync_directory(path):
  if os.name=='nt':return
  fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY)
  try:os.fsync(fd)
  finally:os.close(fd)

 @staticmethod
 def deck_paths(decks):
  by_id={deck['id']:deck for deck in decks}
  if len(by_id)!=len(decks):raise ValueError('Повторяющийся ID колоды')
  paths={}
  def path(key,parents):
   if key in paths:return paths[key]
   if key in parents or key not in by_id:raise ValueError('Неверная иерархия колод')
   deck=by_id[key]
   name=deck['name'].strip().replace('::','：')
   if not name:raise ValueError('У колоды должно быть название')
   parent=deck.get('parent')
   paths[key]=(path(parent,parents|{key})+'::' if parent else '')+name
   return paths[key]
  for key in by_id:path(key,set())
  if len({name.casefold() for name in paths.values()})!=len(paths):
   raise ValueError('Есть колоды с одинаковым путём. Переименуй одну из них перед импортом.')
  return paths

 def model(self,kind):
  name='Folio '+kind;m=self.col.models.by_name(name)
  if m:return m
  m=self.col.models.new(name)
  for field in ['Front','Back','FolioMeta']:self.col.models.add_field(m,self.col.models.new_field(field))
  m['css']='.card {font:22px sans-serif;line-height:1.6;text-align:center;} img{max-width:100%;} '
  if kind=='cloze':
   m['type']=1;t=self.col.models.new_template('Cloze');t.update(qfmt='{{cloze:Front}}',afmt='{{cloze:Front}}<hr>{{Back}}');self.col.models.add_template(m,t)
  else:
   t=self.col.models.new_template('Forward');t.update(qfmt='{{Front}}',afmt='{{FrontSide}}<hr id=answer>{{Back}}');self.col.models.add_template(m,t)
   if kind=='reverse':
    t=self.col.models.new_template('Reverse');t.update(qfmt='{{Back}}',afmt='{{FrontSide}}<hr id=answer>{{Front}}');self.col.models.add_template(m,t)
  self.col.models.add(m);return m
 @staticmethod
 def signature(data):
  return hashlib.sha256(json.dumps([3,data['decks'],data['notes'],data['settings'],[(c['id'],c['note'],c['direction']) for c in data['cards']]],sort_keys=True).encode()).hexdigest()
 def sync(self,data):
  signature=self.signature(data)
  if self.mapping.get('signature')==signature:return
  col=self.col;decks=self.mapping['decks'];notes=self.mapping['notes'];cards=self.mapping['cards']
  paths=self.deck_paths(data['decks'])
  for d in sorted(data['decks'],key=lambda deck:paths[deck['id']].count('::')):
   key=d['id']
   name=paths[key];did=decks.get(key)
   occupied=col.decks.id_for_name(name)
   if occupied and occupied!=did and any(other!=key and native==occupied and other in paths for other,native in decks.items()):
    raise ValueError('Название уже занято другой колодой Anki')
   if did and col.decks.get(did,default=False):
    obj=col.decks.get(did)
    if obj['name']!=name:col.decks.rename(obj,name)
   else:decks[key]=col.decks.id(name)
   if d.get('native_options'):
    continue
   opts={**data['settings'],**d.get('settings',{})};did=decks[d['id']];obj=col.decks.get(did)
   # Each deck owns a preset; the official scheduler applies parent/child limits.
   confname='Folio '+str(did);conf=next((c for c in col.decks.all_config() if c['name']==confname),None)
   if not conf:
    conf=col.decks.add_config(confname)
   config=DeckConfig.Config
   conf['new']['perDay']=opts['newLimit']
   conf['rev']['perDay']=opts['reviewLimit']
   conf['desiredRetention']=opts['retention']
   conf['new']['bury']=conf['rev']['bury']=conf['buryInterdayLearning']=opts['bury']
   conf['newMix']={'mixed':0,'after':1,'before':2}.get(opts['mix'],1)
   random_new=opts['newOrder']=='random'
   conf['newGatherPriority']=config.NEW_CARD_GATHER_PRIORITY_RANDOM_CARDS if random_new else config.NEW_CARD_GATHER_PRIORITY_DECK
   conf['newSortOrder']=config.NEW_CARD_SORT_ORDER_RANDOM_CARD if random_new else config.NEW_CARD_SORT_ORDER_NO_SORT
   conf['reviewOrder']=config.REVIEW_CARD_ORDER_RANDOM if opts['reviewOrder']=='random' else config.REVIEW_CARD_ORDER_DAY
   col.decks.update_config(conf);col.decks.set_config_id_for_deck_dict(obj,conf['id']);col.decks.save(obj)
  card_by_direction={(card['note'],card['direction']):card for card in data['cards']}
  incoming={n['id'] for n in data['notes']}
  removed=[nid for key,nid in notes.items() if key not in incoming]
  if removed:col.remove_notes(removed)
  for key in list(notes):
   if key not in incoming:del notes[key]
  for n in data['notes']:
   meta=json.dumps(n,ensure_ascii=False)
   old=col.get_note(notes[n['id']]) if n['id'] in notes else None
   if n.get('native') and not old:raise ValueError('Записи с типами Anki импортируй через APKG или COLPKG')
   if old and n.get('native'):
    # Preserve arbitrary imported fields and templates; only explicit edits change them.
    original_fields=list(old.fields);original_tags=list(old.tags)
    fields=n.get('fields')
    if fields:
     for k,v in fields.items():
      if k in old:old[k]=v
    if 'tags' in n:old.tags=n['tags']
    if old.fields!=original_fields or old.tags!=original_tags:col.update_note(old)
    if self.mapping.setdefault('note_decks',{}).get(n['id'],n['deck'])!=n['deck']:
     col.set_deck([card.id for card in old.cards()],decks[n['deck']])
    self.mapping.setdefault('note_decks',{})[n['id']]=n['deck']
    self.sync_native_cards(data,n,old)
    continue
   m=self.model(n['type'])
   if old and old.mid!=m['id']:
    # A change of note type is explicit; Anki handles templates/field mapping.
    info=col.models.change_notetype_info(old_notetype_id=old.mid,new_notetype_id=m['id']);info.input.note_ids.append(old.id)
    col.models.change_notetype_of_notes(info.input);old=col.get_note(old.id)
   note=old or col.new_note(m);fields=[field_for_anki(n['front']),field_for_anki(n['back']),meta]
   if note.fields!=fields or note.tags!=n.get('tags',[]):
    note.fields=fields;note.tags=n.get('tags',[])
    if old:col.update_note(note)
   if not old:col.add_note(note,decks[n['deck']]);notes[n['id']]=note.id
   ids=col.find_cards('nid:'+str(note.id))
   if self.mapping.setdefault('note_decks',{}).get(n['id'],n['deck'])!=n['deck']:
    col.set_deck(ids,decks[n['deck']])
   self.mapping.setdefault('note_decks',{})[n['id']]=n['deck']
   stale=[]
   for cid in ids:
    card=col.get_card(cid);direction='c'+str(card.ord+1) if n['type']=='cloze' else 'back' if card.ord else 'front'
    match=card_by_direction.get((n['id'],direction))
    if match:
     if match['id'] not in cards and card.reps==0 and (match.get('schedule',{}).get('reps',0) or match.get('schedule',{}).get('queue',0)<0):self.migrate_schedule(card,match['schedule'])
     cards[match['id']]=cid
    else:stale.append(cid)
   if stale and len(stale)<len(ids):col.remove_cards_and_orphaned_notes(stale)
  active_cards={card['id'] for card in data['cards']}
  self.mapping['cards']={key:cid for key,cid in cards.items() if key in active_cards}
  self.mapping['note_decks']={key:deck for key,deck in self.mapping.get('note_decks',{}).items() if key in incoming}
  self.mapping['signature']=signature
  self.save_map()
 def migrate_schedule(self,card,schedule):
  original_due=card.due
  due=datetime.fromisoformat(schedule['due'].replace('Z','+00:00')).timestamp();state=schedule['state']
  queue=schedule.get('queue')
  card.type=state;card.queue=queue if queue in (0,1,2,3) else 2 if state==2 else 1 if state else 0
  card.due=max(0,self.col.sched.today+math.ceil((due-time.time())/86400)) if card.queue in (2,3) else int(due) if state else card.due
  card.ivl=max(0,int(schedule['scheduled_days']));card.reps=int(schedule['reps']);card.lapses=int(schedule['lapses'])
  if schedule['stability']>0:card.memory_state=FSRSMemoryState(stability=schedule['stability'],difficulty=schedule['difficulty'])
  if schedule.get('queue') in (-1,-2,-3) and schedule.get('reps',0)==0:card.due=original_due
  if schedule.get('queue') in (-1,-2,-3):card.queue=schedule['queue']
  self.col.update_card(card)
 def next(self,deck):
  did=self.mapping['decks'].get(deck)
  if not did:return {'cards':[],'counts':[0,0,0]}
  self.col.decks.select(did);q=self.col.sched.get_queued_cards(fetch_limit=1)
  reverse={v:k for k,v in self.mapping['cards'].items()};out=[]
  for item in q.cards:
   card=self.col.get_card(item.card.id);card.start_timer();self.pending[str(card.id)]=(card,item.states)
   if card.id in reverse:out.append({'id':reverse[card.id],'labels':list(self.col.sched.describe_next_states(item.states))})
  return {'cards':out,'counts':[q.new_count,q.learning_count,q.review_count]}
 def answer(self,card_id,rating):
  cid=self.mapping['cards'][card_id]
  if str(cid) not in self.pending:raise ValueError('Очередь изменилась. Открой повторение снова.')
  card,states=self.pending.pop(str(cid));self.col.sched.answer_card(self.col.sched.build_answer(card=card,states=states,rating=rating-1))
  c=self.col.get_card(cid);return self.summary(c)
 def summary(self,c):
  state={0:0,1:1,2:2,3:3}.get(c.type,2)
  due_value=c.odue if c.odid else c.due
  if c.type in (1,3) and due_value>=1_000_000_000:due=due_value
  elif c.queue in (2,3) or c.queue<0 and c.type in (1,2,3):due=time.time()+(due_value-self.col.sched.today)*86400
  else:due=time.time()
  memory=c.memory_state
  return {'state':state,'queue':c.queue if not c.odid or c.queue<0 else {0:0,1:1 if due_value>=1_000_000_000 else 3,2:2,3:1 if due_value>=1_000_000_000 else 3}.get(c.type,2),'due':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime(due)),'stability':memory.stability if memory else 0,'difficulty':memory.difficulty if memory else 0,'reps':c.reps,'lapses':c.lapses,'learning_steps':0,'scheduled_days':max(0,c.ivl),'elapsed_days':0}
 def hydrate(self,data):
  for card in data['cards']:
   cid=self.mapping['cards'].get(card['id'])
   if cid:
    try:card['schedule']=self.summary(self.col.get_card(cid))
    except Exception:pass
  return data
 def export(self,deck=None):
  with tempfile.TemporaryDirectory() as tmp:
   path=str(Path(tmp)/'Folio.apkg');did=self.mapping['decks'].get(deck) if deck else None
   self.col.export_anki_package(out_path=path,options=ExportAnkiPackageOptions(with_scheduling=True,with_deck_configs=True,with_media=True,legacy=False),limit=DeckIdLimit(did) if did else None)
   return Path(path).read_bytes()
 def import_package(self,raw,data,progress=True):
  with tempfile.TemporaryDirectory() as tmp:
   path=Path(tmp)/'incoming.apkg';path.write_bytes(raw);self.col.import_anki_package(ImportAnkiPackageRequest(package_path=str(path),options=ImportAnkiPackageOptions(with_scheduling=progress,with_deck_configs=True)))
  col=self.col;deckrev={v:k for k,v in self.mapping['decks'].items()};noterev={v:k for k,v in self.mapping['notes'].items()};cardrev={v:k for k,v in self.mapping['cards'].items()}
  byname={}
  for d in sorted(col.decks.all_names_and_ids(),key=lambda d:d.name.count('::')):
   if d.name=='Folio extra review' or d.name.startswith('Folio review ') or d.id==1 and not col.find_cards('did:1'):continue
   key=deckrev.get(d.id) or str(uuid.uuid4());parentname=d.name.rsplit('::',1)[0] if '::' in d.name else None;parent=byname.get(parentname);byname[d.name]=key
   if not any(x['id']==key for x in data['decks']):data['decks'].append({'id':key,'name':d.name.rsplit('::',1)[-1],'parent':parent,'native_options':True})
   self.mapping['decks'][key]=d.id;deckrev[d.id]=key
  self.project_collection(data,deckrev,noterev,cardrev)
  self.mapping.pop('signature',None)
  self.save_map()
  return data

 def project_collection(self,data,deckrev,noterev,cardrev):
  previous_notes={note['id']:note for note in data['notes']}
  previous_cards={card['id']:card for card in data['cards']}
  notes=[]
  cards=[]
  mapping_notes={}
  mapping_cards={}
  note_decks={}
  for nid in self.col.find_notes(''):
   note=self.col.get_note(nid)
   native_cards=note.cards()
   if not native_cards:continue
   key=noterev.get(nid) or str(uuid.uuid4())
   fields=dict(note.items())
   old=previous_notes.get(key,{})
   deck=deckrev[native_cards[0].odid or native_cards[0].did]
   entry={'id':key,'deck':deck,'type':'basic','front':note.fields[0],
          'back':note.fields[1] if len(note.fields)>1 else '',
          'native':True,'fields':fields,'tags':list(note.tags),'options':[],'correct':None}
   meta=fields.get('FolioMeta')
   if meta and self.col.models.get(note.mid)['name'].startswith('Folio '):
    try:
     restored=json.loads(meta)
     if restored.get('type') in ('basic','reverse','choice','cloze'):
      entry={**restored,'id':key,'deck':deck,'tags':list(note.tags)}
      for side,index in [('front',0),('back',1)]:
       text=note.fields[index]
       candidate=old.get(side,entry.get(side,''))
       entry[side]=candidate if field_for_anki(candidate)==text else text
    except (ValueError,TypeError,AttributeError):pass
   notes.append(entry)
   mapping_notes[key]=nid
   note_decks[key]=deck
   for card in native_cards:
    cid=cardrev.get(card.id) or str(uuid.uuid4())
    direction=str(card.ord) if entry.get('native') else ('c'+str(card.ord+1) if entry['type']=='cloze' else 'back' if card.ord else 'front')
    cards.append({'id':cid,'note':key,'direction':direction,'schedule':self.summary(card),
                  'created':previous_cards.get(cid,{}).get('created',int(time.time()*1000))})
    mapping_cards[cid]=card.id
  data.update(notes=notes,cards=cards,reviews=[r for r in data.get('reviews',[]) if r.get('card') in mapping_cards])
  self.mapping.update(notes=mapping_notes,cards=mapping_cards,note_decks=note_decks)

 def rendering(self,key):
  card=self.col.get_card(self.mapping['cards'][key]);return {'front':card.question(),'back':card.answer()}
 def filtered(self,deck,reschedule):
  name=self.col.decks.get(self.mapping['decks'][deck])['name'];did=self.col.decks.id_for_name('Folio extra review')
  if did:self.col.sched.empty_filtered_deck(did)
  else:did=self.col.decks.new_filtered('Folio extra review')
  d=self.col.decks.get(did);d['terms']=[[f'deck:"{name}"',100000,1]];d['resched']=bool(reschedule);self.col.decks.save(d);self.col.sched.rebuild_filtered_deck(did);self.mapping['decks']['__session']=did;return '__session'
 def optimize(self):
  results=[]
  for conf in self.col.decks.all_config():
   if not conf['name'].startswith('Folio '):continue
   dids=self.col.decks.decks_using_config(conf)
   if not dids:continue
   search=' OR '.join('did:'+str(did) for did in dids)
   result=self.col._backend.compute_fsrs_params(search=search,current_params=conf.get('fsrsParams6',[]),ignore_revlogs_before_ms=0,num_of_relearning_steps=1,health_check=True)
   params=list(result.params)
   if params and result.fsrs_items:conf['fsrsParams6']=params;self.col.decks.update_config(conf);results.append(conf['name'])
  return results
 def end_filtered(self):
  did=self.col.decks.id_for_name('Folio extra review')
  if did:self.col.sched.empty_filtered_deck(did)
  return True
 def export_collection(self):
  self.end_filtered()
  with tempfile.TemporaryDirectory() as tmp:
   path=str(Path(tmp)/'Folio.colpkg')
   try:self.col.export_collection_package(path,True,False)
   finally:self.col.reopen()
   return Path(path).read_bytes()
 def merge_collection(self,raw,data):
  with tempfile.TemporaryDirectory() as tmp:
   source=Path(tmp)/'incoming.colpkg';source.write_bytes(raw);core=Core(tmp);col=core.col
   path=col.path;media=col.media.dir();media_db=media.removesuffix('.media')+'.media.db2';col.close()
   try:col._backend.import_collection_package(col_path=path,backup_path=str(source),media_folder=media,media_db=media_db)
   finally:col.reopen()
   try:
    empty_collection=not self.col.card_count() and not data['decks']
    result=self.import_package(core.export(),data)
    if empty_collection:
     prefs=self.col.get_preferences()
     prefs.scheduling.CopyFrom(col.get_preferences().scheduling)
     self.col.set_preferences(prefs)
    return result
   finally:col.close()
 def stats(self,deck):
  if deck:
   ids=self.col.find_cards('did:'+str(self.mapping['decks'][deck]));total=len(ids)
   if not ids:return {'cards':0,'reviews':0,'correct':0,'days':[]}
   clause='where cid in ('+','.join(map(str,ids))+') and ease between 1 and 4'
  else:total=self.col.card_count();clause='where ease between 1 and 4'
  row=self.col.db.first('select count(*), coalesce(sum(ease>1),0) from revlog '+clause)
  start=(int(time.time())-29*86400)*1000
  days=self.col.db.all("select date(id/1000,'unixepoch','localtime'), count(*) from revlog "+clause+' and id>=? group by 1 order by 1',start)
  return {'cards':total,'reviews':row[0],'correct':row[1],'days':days}

 def sync_native_cards(self,data,note,native):
  note.update(front=native.fields[0],back=native.fields[1] if len(native.fields)>1 else '')
  existing={self.mapping['cards'].get(c['id']):c for c in data['cards'] if c['note']==note['id']}
  cards=[]
  for card in native.cards():
   entry=existing.get(card.id)
   if entry is None:
    entry={'id':str(uuid.uuid4()),'note':note['id'],'created':card.id,'schedule':self.summary(card)}
   entry['direction']=str(card.ord)
   self.mapping['cards'][entry['id']]=card.id
   cards.append(entry)
  data['cards']=[c for c in data['cards'] if c['note']!=note['id']]+cards

 def counts(self):
  self.expire_reviews()
  folio_ids={did:key for key,did in self.mapping['decks'].items()}
  counts={}
  def walk(node):
   if node.deck_id in folio_ids:
    counts[folio_ids[node.deck_id]]=[node.new_count,node.learn_count,node.review_count]
   for child in node.children:walk(child)
  walk(self.col.sched.deck_due_tree())
  return counts

 def begin_review(self,payload):
  self.expire_reviews()
  deck=payload.get('deck')
  did=self.mapping['decks'].get(deck)
  token=uuid.uuid4().hex
  filtered=bool(payload.get('filtered'))
  if filtered:
   query=str(payload.get('query','')).strip()
   if did:
    name=self.col.decks.get(did)['name'].replace('\\','\\\\').replace('"','\\"')
    query=f'deck:"{name}"'+(f' ({query})' if query else '')
   if not query:raise ValueError('Выбери колоду или введи запрос Anki')
   self.col.find_cards(query)
   limit=int(payload.get('limit',100000))
   labels=self.col.sched.filtered_deck_order_labels()
   order=int(payload.get('order',1))
   if not 1<=limit<=100000 or not 0<=order<len(labels):raise ValueError('Проверь лимит и порядок')
   did=self.col.decks.new_filtered('Folio review '+token)
   try:
    config=self.col.decks.get(did)
    config['terms']=[[query,limit,order]]
    config['resched']=bool(payload.get('reschedule'))
    self.col.decks.save(config)
    self.col.sched.rebuild_filtered_deck(did)
   except Exception:
    self.col.sched.empty_filtered_deck(did)
    self.col.decks.remove([did])
    raise
  if not did:raise ValueError('Выбери колоду')
  self.sessions[token]={'did':did,'filtered':filtered,'touch':time.monotonic(),'pending':None,'undo':[]}
  return token

 def expire_reviews(self):
  for token,session in list(self.sessions.items()):
   if time.monotonic()-session['touch']>3600:self.close_review(token)

 def close_review(self,token):
  session=self.sessions.pop(token,None)
  if session and session['filtered']:
   self.col.sched.empty_filtered_deck(session['did'])
   self.col.decks.remove([session['did']])
  return True

 def review_session(self,token):
  self.expire_reviews()
  session=self.sessions.get(token)
  if not session:raise ValueError('Сессия закончилась. Открой повторение заново.')
  session['touch']=time.monotonic()
  return session

 def review_next(self,token):
  session=self.review_session(token)
  if self.col.decks.selected()!=session['did']:self.col.decks.select(session['did'])
  queue=self.col.sched.get_queued_cards(fetch_limit=1)
  session['pending']=None
  reverse={cid:key for key,cid in self.mapping['cards'].items()}
  if queue.cards:
   item=queue.cards[0]
   card=self.col.get_card(item.card.id)
   if card.id not in reverse:raise ValueError('Карточка есть в Anki, но не связана с записью Folio')
   card.start_timer()
   ticket=uuid.uuid4().hex
   session['pending']=(ticket,card,item.states)
   return {'id':reverse[card.id],'ticket':ticket,'labels':list(self.col.sched.describe_next_states(item.states))}
  return {'learning':queue.learning_count}

 def review_answer(self,payload):
  session=self.review_session(payload['session'])
  pending=session['pending']
  rating=int(payload['rating'])
  receipt=session.get('receipt')
  if receipt and receipt[:2]==(payload['ticket'],rating):return receipt[2]
  if rating not in range(1,5):raise ValueError('Неверная оценка')
  if not pending or pending[0]!=payload['ticket']:raise ValueError('Карточка уже оценена или очередь обновилась')
  _,card,states=pending
  if card._to_backend_card()!=self.col.get_card(card.id)._to_backend_card():
   session['pending']=None
   raise ValueError('Коллекция изменилась. Обнови карточку перед оценкой.')
  self.col.sched.answer_card(self.col.sched.build_answer(card=card,states=states,rating=rating-1))
  session['pending']=None
  session['undo'].append((self.col.undo_status().last_step,card.id))
  result=self.summary(self.col.get_card(card.id))
  session['receipt']=(payload['ticket'],rating,result)
  return result

 def review_undo(self,token):
  session=self.review_session(token)
  if not session['undo']:raise ValueError('В этой сессии нет оценок для отмены')
  step,cid=session['undo'][-1]
  if self.col.undo_status().last_step!=step:
   raise ValueError('После оценки в коллекции были другие изменения')
  self.col.undo()
  session['undo'].pop()
  session.pop('receipt',None)
  session['pending']=None
  return self.summary(self.col.get_card(cid))

 def browse(self,query,offset=0):
  ids=self.col.find_cards(query)
  reverse={cid:key for key,cid in self.mapping['cards'].items()}
  rows=[]
  for cid in ids[offset:offset+60]:
   card=self.col.get_card(cid)
   note=card.note()
   rows.append({'id':str(cid),'key':reverse.get(cid),'note':str(note.id),'front':note.fields[0],
                'deck':self.col.decks.name(card.odid or card.did),'tags':note.tags,
                'queue':card.queue,'flag':card.user_flag(),'schedule':self.summary(card)})
  return {'total':len(ids),'rows':rows}

 def delete_data(self,data,payload):
  kind=payload.get('kind');deck_keys=set();note_keys=set(payload.get('notes',[]));native_notes=set()
  if kind=='type':
   mid=int(payload['type']);model=self.col.models.get(mid)
   if not model or model['name'].startswith('Folio '):raise ValueError('Этот тип нельзя удалить')
   if self.col.find_notes('mid:'+str(mid)):raise ValueError('Тип используется записями. Сначала удали записи этого типа или смени их тип.')
   self.col.models.remove(mid);return
  if kind=='deck':
   key=payload['deck']
   if not any(d['id']==key for d in data['decks']):raise ValueError('Колода не найдена')
   deck_keys={key}
   while True:
    more={d['id'] for d in data['decks'] if d.get('parent') in deck_keys}-deck_keys
    if not more:break
    deck_keys.update(more)
   dids={self.mapping['decks'][key] for key in deck_keys if key in self.mapping['decks']}
   if any(key not in deck_keys and did in dids for key,did in self.mapping['decks'].items()):
    raise ValueError('Несколько колод Folio связаны с одной колодой Anki. Сначала устрани совпадение.')
   for token,session in list(self.sessions.items()):
    if session['filtered']:self.close_review(token)
   for nid in self.col.find_notes(''):
    note=self.col.get_note(nid)
    cards=note.cards()
    if any((card.odid or card.did) in dids for card in cards) and any((card.odid or card.did) not in dids for card in cards):
     # Preserve the surviving subset of templates instead of regenerating a removed sibling.
     if 'FolioMeta' in note and note['FolioMeta']:
      note['FolioMeta']=''
      self.col.update_note(note)
   if dids:self.col.decks.remove(list(dids))
   data['decks']=[d for d in data['decks'] if d['id'] not in deck_keys]
   for key in deck_keys:self.mapping['decks'].pop(key,None)
   self.project_collection(data,{v:k for k,v in self.mapping['decks'].items()},
                           {v:k for k,v in self.mapping['notes'].items()},{v:k for k,v in self.mapping['cards'].items()})
   self.mapping.pop('signature',None)
   self.save_map()
   return
  elif kind!='notes':raise ValueError('Неизвестное удаление')
  for cid in payload.get('cards',[]):native_notes.add(self.col.get_card(int(cid)).nid)
  native_notes.update(self.mapping['notes'][key] for key in note_keys if key in self.mapping['notes'])
  note_keys.update(key for key,nid in self.mapping['notes'].items() if nid in native_notes)
  if native_notes:self.col.remove_notes(list(native_notes))
  removed_cards={c['id'] for c in data['cards'] if c['note'] in note_keys}
  data['notes']=[n for n in data['notes'] if n['id'] not in note_keys]
  data['cards']=[c for c in data['cards'] if c['id'] not in removed_cards]
  if 'reviews' in data:data['reviews']=[r for r in data['reviews'] if r.get('card') not in removed_cards]
  data['decks']=[d for d in data['decks'] if d['id'] not in deck_keys]
  for key in note_keys:
   self.mapping['notes'].pop(key,None);self.mapping.get('note_decks',{}).pop(key,None)
  for key in removed_cards:self.mapping['cards'].pop(key,None)
  dids=[self.mapping['decks'].pop(key) for key in deck_keys if key in self.mapping['decks']]
  if dids:self.col.decks.remove(dids)
  self.mapping.pop('signature',None);self.sync(data);self.save_map()

 def bulk_cards(self,payload):
  ids=list(dict.fromkeys(int(cid) for cid in payload['ids']))
  if not ids or len(ids)>10000:raise ValueError('Выбери от 1 до 10000 карточек')
  operation=payload['operation']
  value=payload.get('value')
  scheduler=self.col.sched
  if operation=='suspend':scheduler.suspend_cards(ids)
  elif operation=='restore':scheduler.unsuspend_cards(ids)
  elif operation=='bury':scheduler.bury_cards(ids)
  elif operation=='new':scheduler.schedule_cards_as_new(ids,restore_position=True)
  elif operation=='due':scheduler.set_due_date(ids,str(value))
  elif operation=='position':scheduler.reposition_new_cards(ids,int(value),1,False,True)
  elif operation=='flag':
   if int(value) not in range(8):raise ValueError('Неверный флаг')
   self.col.set_user_flag_for_cards(int(value),ids)
  else:raise ValueError('Неизвестное действие')
  return True

 def types(self):
  return [self.type_info(model) for model in self.col.models.all() if not model['name'].startswith('Folio ')]

 def type_info(self,model):
  return {'id':str(model['id']),'name':model['name'],'kind':model['type'],'css':model['css'],
          'fields':[{'name':f['name'],'ord':f['ord']} for f in model['flds']],
          'templates':[{'name':t['name'],'ord':t['ord'],'front':t['qfmt'],'back':t['afmt']} for t in model['tmpls']]}

 def save_type(self,payload):
  name=str(payload['name']).strip()
  if not name or name.startswith('Folio ') or len(name)>120:raise ValueError('Укажи имя типа записи')
  mid=int(payload['id']) if payload.get('id') else None
  original=self.col.models.get(mid) if mid else None
  if mid and (not original or original['name'].startswith('Folio ')):raise ValueError('Выбери пользовательский тип')
  existing=self.col.models.id_for_name(name)
  if existing and existing!=mid:raise ValueError('Тип с таким именем уже есть')
  fields=payload['fields'];templates=payload['templates']
  if not fields or not templates:raise ValueError('Добавь хотя бы одно поле и шаблон')
  names=[str(f['name']).strip() for f in fields]
  if any(not n for n in names) or len(set(names))!=len(names):raise ValueError('Названия полей должны быть уникальными')
  model=deepcopy(original) if original else self.col.models.new(name)
  model['name']=name;model['css']=str(payload.get('css',''))
  model['flds']=[];model['tmpls']=[]
  for f,field_name in zip(fields,names):
   ordinal=f.get('ord')
   field=deepcopy(original['flds'][ordinal]) if original and ordinal is not None else self.col.models.new_field(field_name)
   field['name']=field_name
   model['flds'].append(field)
  for t in templates:
   ordinal=t.get('ord')
   template=deepcopy(original['tmpls'][ordinal]) if original and ordinal is not None else self.col.models.new_template(t['name'])
   template.update(name=t['name'],qfmt=t['front'],afmt=t['back'])
   model['tmpls'].append(template)
  if original:self.col.models.update_dict(model)
  else:mid=self.col.models.add_dict(model).id
  return self.type_info(self.col.models.get(mid))

 def add_custom_note(self,data,payload):
  model=self.col.models.get(int(payload['type']))
  if not model or model['name'].startswith('Folio '):raise ValueError('Выбери пользовательский тип записи')
  did=self.mapping['decks'].get(payload['deck'])
  if not did:raise ValueError('Выбери колоду')
  note=self.col.new_note(model)
  for name in note.keys():note[name]=field_for_anki(payload['fields'].get(name,''))
  note.tags=payload.get('tags',[])
  # Check before committing: Anki uses the first field to identify notes.
  if not note.fields[0].strip():raise ValueError('Заполни первое поле')
  if not self.col.add_note(note,did).count:
   self.col.remove_notes([note.id])
   raise ValueError('Запись не создаёт карточек. Проверь поля и шаблон.')
  key=str(uuid.uuid4())
  entry={'id':key,'deck':payload['deck'],'type':'basic','native':True,'front':note.fields[0],
         'back':note.fields[1] if len(note.fields)>1 else '',
         'fields':dict(note.items()),'tags':note.tags,'options':[],'correct':None}
  data['notes'].append(entry)
  self.mapping['notes'][key]=note.id
  self.mapping.setdefault('note_decks',{})[key]=entry['deck']
  self.sync_native_cards(data,entry,note)
  self.save_map()
  return key

 def detailed_stats(self,query,days):
  if days not in (30,90,365):raise ValueError('Неверный период')
  return MessageToDict(self.col._backend.graphs(search=query,days=days),preserving_proto_field_name=True)

 def card_stats(self,cid):
  return MessageToDict(self.col._backend.card_stats(int(cid)),preserving_proto_field_name=True)

 def deck_options(self,key):
  did=self.mapping['decks'][key]
  options=self.col._backend.get_deck_configs_for_update(did)
  result=MessageToDict(options,preserving_proto_field_name=True,always_print_fields_with_no_presence=True)
  result['scheduling']=MessageToDict(self.col.get_preferences().scheduling,preserving_proto_field_name=True,always_print_fields_with_no_presence=True)
  return result

 def save_deck_options(self,payload):
  from google.protobuf.json_format import ParseDict
  did=self.mapping['decks'][payload['deck']]
  old=self.col._backend.get_deck_configs_for_update(did)
  preset=next((row.config for row in old.all_config if str(row.config.id)==payload.get('preset')),None)
  if preset is None:raise ValueError('Пресет больше не существует')
  config=DeckConfig()
  config.CopyFrom(preset)
  if payload.get('new_name'):
   config.id=0
   config.name=str(payload['new_name']).strip()
   if not config.name:raise ValueError('Укажи название пресета')
  changes=payload.get('config',{})
  # The generated backend validates values and applies Anki's rescheduling rules.
  ParseDict(changes,config.config)
  for key in ('learn_steps','relearn_steps'):
   if any(not math.isfinite(v) or v<=0 for v in getattr(config.config,key)):raise ValueError('Шаги должны быть положительными')
  if not .70<=config.config.desired_retention<=.99:raise ValueError('Цель запоминания от 70% до 99%')
  prefs=self.col.get_preferences()
  rollover=int(payload['rollover'])
  learn_ahead=int(payload['learn_ahead'])
  if not 0<=rollover<=23 or not 0<=learn_ahead<=180:raise ValueError('Проверь начало дня и окно повторения')
  limits=type(old.current_deck.limits)()
  ParseDict(payload.get('limits',{}),limits)
  self.col._backend.update_deck_configs(
   target_deck_id=did,configs=[config],removed_config_ids=[],
   mode=1 if payload.get('children') else 0,card_state_customizer=old.card_state_customizer,
   limits=limits,new_cards_ignore_review_limit=bool(payload.get('ignore_review_limit')),
   fsrs=True,apply_all_parent_limits=bool(payload.get('parent_limits')),
   fsrs_reschedule=bool(payload.get('reschedule')),fsrs_health_check=old.fsrs_health_check,
  )
  if prefs.scheduling.rollover!=rollover or prefs.scheduling.learn_ahead_secs!=60*learn_ahead:
   prefs.scheduling.rollover=rollover
   prefs.scheduling.learn_ahead_secs=60*learn_ahead
   self.col.set_preferences(prefs)
  return True

 def update_type_records(self,data,type_id):
  for entry in data['notes']:
   if not entry.get('native'):continue
   note=self.col.get_note(self.mapping['notes'][entry['id']])
   if note.mid!=type_id:continue
   entry.update(fields=dict(note.items()),front=note.fields[0],back=note.fields[1] if len(note.fields)>1 else '')
   self.sync_native_cards(data,entry,note)
  self.save_map()

 def optimize_preset(self,payload):
  preset=self.col.decks.get_config(int(payload['preset']))
  if not preset:raise ValueError('Пресет не найден')
  deck_ids=self.col.decks.decks_using_config(preset)
  deck_ids=deck_ids or [self.mapping['decks'][payload['deck']]]
  search=payload.get('search','').strip() or ' OR '.join('did:'+str(did) for did in deck_ids)
  before=payload.get('before','')
  before_ms=int(datetime.fromisoformat(before).timestamp()*1000) if before else 0
  result=self.col._backend.compute_fsrs_params(search=search,current_params=preset.get('fsrsParams6',[]),ignore_revlogs_before_ms=before_ms,num_of_relearning_steps=int(payload['relearn']),health_check=True)
  return list(result.params) if result.fsrs_items else []
