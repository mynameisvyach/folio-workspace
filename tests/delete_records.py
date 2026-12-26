import sys,tempfile,copy,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'app'))
from server import Workspace
class DeleteTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.w=Workspace(self.tmp.name)
  self.data={'format':'folio-1','reviews':[],'settings':{'retention':.9,'newLimit':20,'reviewLimit':200,'bury':True,'mix':'after','newOrder':'deck','reviewOrder':'due'},'decks':[{'id':'parent','name':'Physics','parent':None},{'id':'a','name':'Mechanics','parent':'parent'},{'id':'b','name':'Other','parent':None}],'notes':[{'id':'n','deck':'a','type':'reverse','front':'Question','back':'Answer'},{'id':'keep','deck':'b','type':'basic','front':'Keep','back':'Keep answer'}],'cards':[{'id':'c','note':'n','direction':'front'},{'id':'r','note':'n','direction':'back'},{'id':'k','note':'keep','direction':'front'}]}
  self.w.action('cards-save',{'rev':0,'data':self.data})
 def tearDown(self):self.w.core.col.close();self.w.db.close();self.tmp.cleanup()
 def test_delete_from_browser_removes_siblings(self):
  cid=self.w.core.mapping['cards']['c'];state=self.w.action('anki-delete',{'kind':'notes','cards':[str(cid)],'rev':1})
  self.assertEqual([n['id'] for n in state['data']['notes']],['keep']);self.assertEqual(len(self.w.core.col.find_cards('')),1)
  self.w.core.sync(state['data']);self.assertEqual(len(self.w.core.col.find_cards('')),1)
 def test_delete_deck_and_descendants(self):
  did=self.w.core.mapping['decks']['a'];state=self.w.action('anki-delete',{'kind':'deck','deck':'parent','rev':1})
  self.assertEqual([d['id'] for d in state['data']['decks']],['b']);self.assertIsNone(self.w.core.col.decks.get(did,default=False));self.assertEqual(len(self.w.core.col.find_cards('')),1)
 def test_conflict_preserves_records(self):
  with self.assertRaises(ValueError):self.w.action('anki-delete',{'kind':'notes','notes':['n'],'rev':0})
  self.assertEqual(len(self.w.core.col.find_cards('')),3)
 def test_types_reject_used_and_remove_empty(self):
  model=self.w.core.col.models.by_name('Basic');mid=model['id'];note=self.w.core.col.new_note(model);note['Front']='native';self.w.core.col.add_note(note,self.w.core.mapping['decks']['b'])
  with self.assertRaises(ValueError):self.w.action('anki-delete',{'kind':'type','type':str(mid),'rev':1})
  self.assertIsNotNone(self.w.core.col.models.get(mid));self.w.core.col.remove_notes([note.id]);self.w.action('anki-delete',{'kind':'type','type':str(mid),'rev':1});self.assertIsNone(self.w.core.col.models.get(mid))
if __name__=='__main__':unittest.main()
