"""Regression cases for the Folio 0.5.7 audit, using throwaway workspaces."""
import base64
import copy
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
from exam_answers import ids_from_text
from reportlab.pdfgen.canvas import Canvas
from server import Workspace


def snapshot():
    return {
        'format': 'folio-1',
        'decks': [{'id': 'a', 'name': 'A', 'parent': None}, {'id': 'b', 'name': 'B', 'parent': None}],
        'notes': [{'id': 'n', 'deck': 'a', 'type': 'basic', 'front': 'Original', 'back': 'Answer'}],
        'cards': [{'id': 'front', 'note': 'n', 'direction': 'front', 'created': 0}],
        'reviews': [],
        'settings': {'retention': .9, 'newLimit': 20, 'reviewLimit': 200, 'bury': True,
                     'mix': 'after', 'newOrder': 'deck', 'reviewOrder': 'due'},
    }


class AuditTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.ws = Workspace(self.folder.name)
        self.addCleanup(self.ws.db.close)
        self.addCleanup(self.ws.core.col.close)
        self.data = snapshot()
        self.ws.action('cards-save', {'rev': 0, 'data': self.data})

    def test_reject_same_deck_path_without_mutation(self):
        data = copy.deepcopy(self.data)
        data['decks'][1]['name'] = 'a'
        with self.assertRaises(ValueError):
            self.ws.action('cards-save', {'rev': 1, 'data': data})
        self.assertEqual(self.ws.get('cards')['rev'], 1)
        self.assertEqual(len(self.ws.core.col.find_cards('')), 1)

    def test_rollback_after_native_write(self):
        before = self.ws.core.col.find_cards('')
        data = copy.deepcopy(self.data)
        data['notes'].clear()
        data['cards'].clear()
        with patch.object(self.ws, 'put', side_effect=OSError('simulated commit failure')):
            with self.assertRaises(OSError):
                self.ws.action('cards-save', {'rev': 1, 'data': data})
        self.assertEqual(self.ws.core.col.find_cards(''), before)
        self.assertEqual(self.ws.action('cards-load', None)['rev'], 1)

    def test_split_note_survives_deck_delete(self):
        self.data['notes'][0]['type'] = 'reverse'
        self.data['cards'].append({'id': 'back', 'note': 'n', 'direction': 'back', 'created': 0})
        self.ws.action('cards-save', {'rev': 1, 'data': self.data})
        mapping = self.ws.core.mapping
        self.ws.core.col.set_deck([mapping['cards']['back']], mapping['decks']['b'])
        self.ws.action('anki-delete', {'rev': 2, 'kind': 'deck', 'deck': 'a'})
        restored = self.ws.action('cards-load', None)['data']
        self.assertEqual(restored['notes'][0]['deck'], 'b')
        self.assertEqual([card['id'] for card in restored['cards']], ['back'])
        self.assertEqual(len(self.ws.core.col.find_cards('')), 1)

    def test_import_preserves_suspended_new_card(self):
        card = self.ws.core.mapping['cards']['front']
        self.ws.core.col.sched.suspend_cards([card])
        exported = self.ws.action('cards-load', None)['data']
        with tempfile.TemporaryDirectory() as folder:
            target = Workspace(folder)
            try:
                target.action('cards-save', {'rev': 0, 'data': exported})
                native = target.core.col.get_card(target.core.mapping['cards']['front'])
                self.assertEqual(native.queue, -1)
            finally:
                target.core.col.close()
                target.db.close()

    def test_reimport_refreshes_text_and_keeps_card_id(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Workspace(folder)
            try:
                empty = {**snapshot(), 'decks': [], 'notes': [], 'cards': []}
                imported = target.core.import_package(self.ws.core.export(), empty)
                key = imported['cards'][0]['id']
                note = self.ws.core.col.get_note(self.ws.core.mapping['notes']['n'])
                note.fields[0] = 'Updated APKG'
                self.ws.core.col.update_note(note)
                # The bundled Anki importer compares timestamps in whole seconds.
                self.ws.core.col.db.execute('update notes set mod=mod+2 where id=?', note.id)
                updated = target.core.import_package(self.ws.core.export(), imported)
                self.assertEqual(updated['notes'][0]['front'], 'Updated APKG')
                self.assertEqual(updated['cards'][0]['id'], key)
                target.core.sync(updated)
                self.assertEqual(target.core.col.get_note(target.core.mapping['notes'][updated['notes'][0]['id']]).fields[0], 'Updated APKG')
            finally:
                target.core.col.close()
                target.db.close()

    def test_settings_keep_latest_collection(self):
        data = copy.deepcopy(self.data)
        data['notes'][0]['front'] = 'Edited on phone'
        self.ws.action('cards-save', {'rev': 1, 'data': data})
        result = self.ws.action('settings-save', {'changes': {'newLimit': 25}})
        self.assertEqual(result['rev'], 3)
        self.assertEqual(result['data']['notes'][0]['front'], 'Edited on phone')

    def test_expired_filter_releases_cards_in_counts(self):
        token = self.ws.action('anki-review-start', {'deck': 'a', 'filtered': True, 'reschedule': False})
        self.ws.core.sessions[token]['touch'] -= 3700
        self.assertEqual(self.ws.action('anki-counts', None)['a'][0], 1)

    def test_pdf_cleanup_and_question_order(self):
        buf = io.BytesIO()
        pdf = Canvas(buf)
        pdf.drawString(30, 30, 'Audit')
        pdf.save()
        self.ws.action('board-pdf-info', {'name': 'test.pdf', 'data': base64.b64encode(buf.getvalue()).decode()})
        folder = Path(self.folder.name) / 'pdf-imports'
        self.assertEqual(len(list(folder.glob('*.pdf'))), 1)
        self.ws.pdf_imports.clear()
        self.ws.clean_pdf_imports()
        self.assertEqual(len(list(folder.glob('*.pdf'))), 0)
        self.assertEqual(ids_from_text('2. № 222\n1. № 111\nОтветы\n№ 111\n№ 222', '12345'), ['111', '222'])


if __name__ == '__main__':
    unittest.main()
