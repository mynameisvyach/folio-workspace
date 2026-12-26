import sys,tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'app'))
from server import Workspace
with tempfile.TemporaryDirectory() as root:
 w=Workspace(root)
 empty={'format':'folio-1','decks':[{'id':'d','name':'Физика','parent':None}],'notes':[],'cards':[],'reviews':[],'settings':{'retention':.9,'newLimit':20,'reviewLimit':200,'bury':True,'mix':'after','newOrder':'deck','reviewOrder':'due'}}
 w.action('cards-save',{'rev':0,'data':empty})
 x=w.action('anki-type-save',{'rev':1,'name':'Формула','css':'','fields':[{'name':'Вопрос'},{'name':'Ответ'}],'templates':[{'name':'Лицевая','front':'{{Вопрос}}','back':'{{Ответ}}'},{'name':'Обратная','front':'{{Ответ}}','back':'{{Вопрос}}'}]})
 custom=next(t for t in w.action('anki-types',None) if t['name']=='Формула')
 data=w.action('anki-custom-note',{'rev':x['rev'],'type':custom['id'],'deck':'d','fields':{'Вопрос':'Энергия','Ответ':'<span data-latex="mv^2/2"></span>'}})
 assert len(data['data']['cards'])==2
 token=w.action('anki-review-start',{'deck':'d'})
 other=w.action('anki-review-start',{'deck':'d'})
 c=w.action('anki-review-next',token)
 stale=w.action('anki-review-next',other)
 w.action('anki-review-answer',{'session':token,'ticket':c['ticket'],'rating':4})
 try:w.action('anki-review-answer',{'session':other,'ticket':stale['ticket'],'rating':4})
 except ValueError:pass
 else:raise AssertionError('Stale answer allowed')
 assert w.action('anki-review-undo',token)['reps']==0
 assert len(w.action('anki-browse',{'query':'deck:Физика'} )['rows'])==2
 f=w.action('anki-review-start',{'deck':'d','query':'is:new','filtered':True,'reschedule':False,'limit':50,'order':1})
 assert w.action('anki-review-next',f).get('id')
 w.action('anki-review-close',f)
 opt=w.action('anki-options','d')
 result=w.action('anki-options-save',{'rev':data['rev'],'deck':'d','preset':opt['current_deck']['config_id'],'new_name':'Мой пресет','config':{'new_per_day':8,'desired_retention':.92},'limits':{'new_today':3},'rollover':4,'learn_ahead':20})
 opt=w.action('anki-options','d')
 assert opt['current_deck']['limits']['new_today']==3
 assert next(p['config'] for p in opt['all_config'] if p['config']['id']==opt['current_deck']['config_id'])['name']=='Мой пресет'
 w.action('anki-graphs',{'query':'deck:Физика','days':90})
 w.action('anki-card-stats',w.action('anki-browse',{})['rows'][0]['id'])
 print('PASS templates, formula, concurrent review, undo, filter, search, presets and stats')
 w.core.col.close()
