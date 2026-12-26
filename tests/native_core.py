import sys,tempfile,unittest,json
sys.path.insert(0,'app')
from anki_core import Core
class NativeTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.core=Core(self.tmp.name)
  self.data={'settings':{'retention':.9,'newLimit':20,'reviewLimit':200,'bury':True,'mix':'after','newOrder':'deck','reviewOrder':'due'},'decks':[{'id':'parent','name':'Physics','parent':None},{'id':'a','name':'Mechanics','parent':'parent'},{'id':'b','name':'Optics','parent':'parent'}],'notes':[{'id':'n','deck':'a','type':'basic','front':'Question','back':'Answer'}],'cards':[{'id':'c','note':'n','direction':'front'}]};self.core.sync(self.data)
 def tearDown(self):self.core.col.close();self.tmp.cleanup()
 def test_selection_and_answer(self):
  self.assertFalse(self.core.next('b')['cards']);self.assertEqual(self.core.next('parent')['cards'][0]['id'],'c');s=self.core.answer('c',4);self.assertEqual(s['state'],2);self.assertEqual(s['reps'],1);self.assertFalse(self.core.next('a')['cards'])
 def test_export_import_history(self):
  self.core.next('a');self.core.answer('c',3);raw=self.core.export('parent')
  with tempfile.TemporaryDirectory() as d:
   other=Core(d);data={'decks':[],'notes':[],'cards':[]};other.import_package(raw,data);self.assertEqual(len(data['cards']),1);self.assertEqual(data['cards'][0]['schedule']['reps'],1);other.col.close()
 def test_filtered_preview_preserves_schedule(self):
  self.core.next('a');before=self.core.answer('c',4);deck=self.core.filtered('parent',False);self.assertEqual(self.core.next(deck)['cards'][0]['id'],'c');after=self.core.answer('c',4);self.assertEqual(before['reps'],after['reps']);self.assertEqual(before['scheduled_days'],after['scheduled_days'])
 def test_undo_and_unchanged_save(self):
  self.core.next('a');self.core.answer('c',4);self.core.sync(self.data);self.core.col.undo();self.assertEqual(self.core.hydrate(self.data)['cards'][0]['schedule']['reps'],0)
 def test_collection_package_merge(self):
  self.core.next('a');self.core.answer('c',4);raw=self.core.export_collection()
  with tempfile.TemporaryDirectory() as folder:
   other=Core(folder);result=other.merge_collection(raw,{'decks':[],'notes':[],'cards':[]});self.assertEqual(result['cards'][0]['schedule']['reps'],1);other.col.close()
 def test_type_change_creates_reverse_card(self):
  self.data['notes'][0]['type']='reverse';self.data['cards'].append({'id':'r','note':'n','direction':'back'});self.core.sync(self.data);self.assertIn('r',self.core.mapping['cards']);self.assertEqual(len(self.core.col.get_note(self.core.mapping['notes']['n']).cards()),2)
 def test_migrate_old_schedule(self):
  note={'id':'legacy','deck':'a','type':'basic','front':'Legacy','back':'answer'}
  self.data['notes'].append(note);self.data['cards'].append({'id':'legacyCard','note':'legacy','direction':'front','schedule':{'due':'2031-01-01T00:00:00Z','state':2,'reps':10,'lapses':1,'scheduled_days':42,'stability':35,'difficulty':4}})
  self.core.sync(self.data);card=self.core.col.get_card(self.core.mapping['cards']['legacyCard']);self.assertEqual(card.reps,10);self.assertEqual(card.memory_state.stability,35)
if __name__=='__main__':unittest.main()
