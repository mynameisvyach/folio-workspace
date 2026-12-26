"""Regression checks against disposable profiles."""
import base64
import copy
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
from audit_regressions import snapshot
from exam_answers import task_positions
from server import Workspace
from PIL import Image


class ReleaseTests(unittest.TestCase):
    def open(self, folder):
        ws = Workspace(folder)
        self.addCleanup(ws.db.close)
        self.addCleanup(ws.core.col.close)
        return ws

    def profile(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        return directory.name

    def test_interrupted_save_recovers_same_card_and_history(self):
        folder = self.profile()
        setup = """
import os, sys
from server import Workspace
ws = Workspace(sys.argv[1])
data = %r
ws.action('cards-save', {'rev':0, 'data':data})
token = ws.core.begin_review({'deck':'a'})
card = ws.core.review_next(token)
ws.core.review_answer({'session':token, 'ticket':card['ticket'], 'rating':4})
def interrupt(*args):
    ws.core.col.close()
    os._exit(27)
ws.put = interrupt
data['notes'].clear()
data['cards'].clear()
ws.action('cards-save', {'rev':1, 'data':data})
""" % snapshot()
        env = {**os.environ, 'PYTHONPATH': str(Path(__file__).resolve().parents[1] / 'app')}
        result = subprocess.run([sys.executable, '-c', setup, folder], env=env)
        self.assertEqual(result.returncode, 27)
        ws = self.open(folder)
        card = ws.action('cards-load', None)['data']['cards'][0]
        self.assertEqual(card['schedule']['reps'], 1)
        self.assertEqual(ws.core.col.db.scalar('select count(*) from revlog'), 1)
        self.assertFalse((Path(folder) / 'cards-transaction').exists())

    def test_removed_cloze_does_not_block_review(self):
        ws = self.open(self.profile())
        data = snapshot()
        data['notes'][0].update(type='cloze', front='{{c1::one}} {{c3::three}}')
        data['cards'] = [{'id':f'c{n}','note':'n','direction':f'c{n}'} for n in (1,3)]
        ws.action('cards-save', {'rev':0,'data':copy.deepcopy(data)})
        remaining = ws.core.mapping['cards']['c3']
        data['notes'][0]['front'] = '{{c3::three}}'
        data['cards'].pop(0)
        ws.action('cards-save', {'rev':1,'data':data})
        self.assertEqual(ws.core.col.find_cards(''), [remaining])
        token = ws.core.begin_review({'deck':'a'})
        self.assertEqual(ws.core.review_next(token)['id'], 'c3')

    def test_native_json_and_duplicate_directions_refused(self):
        ws = self.open(self.profile())
        data = snapshot()
        data['notes'][0]['native'] = True
        with self.assertRaisesRegex(ValueError, 'APKG'):
            ws.action('cards-save', {'rev':0,'data':data})
        del data['notes'][0]['native']
        data['cards'].append({**data['cards'][0],'id':'duplicate'})
        with self.assertRaisesRegex(ValueError, 'направление'):
            ws.action('cards-save', {'rev':0,'data':data})

    def test_answer_retry_and_filtered_reminder(self):
        ws = self.open(self.profile())
        ws.action('cards-save', {'rev':0,'data':snapshot()})
        token = ws.core.begin_review({'deck':'a'})
        entry = ws.core.review_next(token)
        payload = {'session':token,'ticket':entry['ticket'],'rating':4}
        self.assertEqual(ws.core.review_answer(payload), ws.core.review_answer(payload))
        self.assertEqual(ws.core.col.db.scalar('select count(*) from revlog'), 1)
        ws.core.close_review(token)
        card = ws.core.col.get_card(next(iter(ws.core.mapping['cards'].values())))
        card.due = ws.core.col.sched.today
        ws.core.col.update_card(card)
        original = ws.action('notifications-list', None)['events']
        self.assertEqual(len(original), 1)
        filtered = ws.core.begin_review({'deck':'a','filtered':True})
        self.assertTrue(ws.action('notifications-list', None)['events'][0]['filtered'])
        ws.core.close_review(filtered)
        self.assertEqual(ws.action('notifications-list', None)['events'], original)

    def test_asset_reference_and_legacy_board(self):
        ws = self.open(self.profile())
        img = io.BytesIO()
        Image.new('RGB',(2,2)).save(img, 'PNG')
        src = 'data:image/png;base64,' + base64.b64encode(img.getvalue()).decode()
        item = {'type':'image','id':'i','x':0,'y':0,'w':100,'h':100,'src':src}
        ws.put('board', {'_rev':1,'docs':[{'id':'d','items':[item]}]})
        self.assertEqual(ws.action('board-load',None)['docs'][0]['items'][0]['src'], src)
        asset = ws.action('board-asset',src)
        doc = {'id':'d','items':[{k:v for k,v in item.items() if k!='src'}]}
        doc['items'][0]['asset'] = asset
        self.assertEqual(ws.action('board-save',{'_rev':1,'docs':[doc]}),2)
        self.assertNotIn('src',ws.get('board')['docs'][0]['items'][0])
        self.assertEqual(ws.action('board-load',None)['docs'][0]['items'][0]['src'],src)

    def test_media_rollback_on_failed_import(self):
        source = self.open(self.profile())
        target = self.open(self.profile())
        name = source.core.col.media.write_data('test.png', b'temporary fixture')
        data = snapshot()
        data['notes'][0]['front'] = f'<img src="/media/{name}">'
        source.action('cards-save', {'rev':0,'data':data})
        empty = {**snapshot(), 'decks':[], 'notes':[], 'cards':[]}
        payload = {'raw':base64.b64encode(source.core.export('a')).decode(),'empty':empty}
        with patch.object(target, 'put', side_effect=OSError('write failed')):
            with self.assertRaises(OSError):
                target.action('anki-import', payload)
        self.assertEqual(target.core.col.card_count(),0)
        self.assertFalse((Path(target.core.col.media.dir())/name).exists())

    def test_mixed_exam_positions(self):
        self.assertEqual(task_positions('1. Тип 1 № 55\n№ 56\n3. Тип 3 № 57', '999'),
                         [{'number':1,'id':'55'},{'number':2,'id':'56'},{'number':3,'id':'57'}])
        self.assertEqual(task_positions('1. № 55\n3. № 57','999')[1], {'number':2,'id':None})


if __name__ == '__main__':
    unittest.main()
