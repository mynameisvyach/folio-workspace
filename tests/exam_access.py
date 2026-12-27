"""Check import access handling independently of the live account."""
import io
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
from exam_runtime import ExamBrowser, ExamLoginRequired, ExamPrintUnavailable, VARIANT_SUBJECTS
from server import Handler, Server, Workspace

MATH = 'https://math-ege.sdamgia.ru/test?id=999999999991'


class ExamAccessTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = temp.name
        self.exam = ExamBrowser(self.folder)

    def test_public_import_uses_the_variant_domain_for_all_subjects(self):
        with patch.object(self.exam, 'fetch', return_value=b'%PDF-fixture') as fetch, \
             patch('exam_runtime.subprocess.run') as extract, \
             patch('exam_runtime.pdf_pages', return_value={'pages': []}):
            extract.return_value.returncode = 0
            extract.return_value.stdout = '1. № 12'.encode()
            for subject in VARIANT_SUBJECTS:
                value = f'https://{subject}.sdamgia.ru/test?id=57'
                result = self.exam.load({'value': value})
                self.assertEqual(result['subject'], subject)
                self.assertEqual(result['problems'], ['12'])
                self.assertTrue(fetch.call_args.args[0].startswith(value+'&'))
                self.assertFalse(self.exam.status()['authenticated'])

    def test_protected_pdf_does_not_invalidate_saved_sessions(self):
        self.exam.logged = True
        with patch.object(self.exam, 'fetch', return_value=b'%PDF-fixture'), \
             patch('exam_runtime.subprocess.run') as extract, \
             patch('exam_runtime.pdf_pages') as render:
            extract.return_value.returncode = 0
            extract.return_value.stdout = 'Доступ запрещён. Необходимо авторизоваться'.encode()
            with self.assertRaises(ExamLoginRequired):
                self.exam.load({'value':MATH})
            render.assert_not_called()
            self.assertTrue(self.exam.status()['authenticated'])

    def test_login_is_required_only_for_access_replies(self):
        cases = [(401, b'', ExamLoginRequired),
                 (403, 'Требуется авторизация'.encode(), ExamLoginRequired),
                 (403, b'<html>cf-chl-test</html>', ValueError),
                 (404, b'', ValueError), (503, b'', ValueError)]
        for status, body, expected in cases:
            with self.subTest(status=status, body=body):
                def refuse(*args, **kwargs):
                    raise HTTPError(MATH,status,'fixture',{},io.BytesIO(body))
                with patch.object(self.exam.opener,'open',side_effect=refuse):
                    with self.assertRaises(expected) as cm:
                        self.exam.load({'value':MATH})
                    self.assertEqual(isinstance(cm.exception,ExamLoginRequired),
                                     expected is ExamLoginRequired)

    def test_math_uses_pdf_links_from_the_authorized_print_page(self):
        main = b'<a href="/test?id=999999999991&amp;print=true">Print</a>'
        printable = (b'<a href="https://phys-ege.sdamgia.ru/test?id=999999999991&amp;pdf=h&amp;print=true">Wrong host</a>'
                     b'<a href="/test?id=11&amp;pdf=h&amp;print=true">Wrong variant</a>'
                     b'<a href="/test?id=999999999991&amp;pdf=true&amp;print=true">Portrait</a>')
        with patch.object(self.exam, 'fetch', side_effect=[ExamLoginRequired(), main, printable, b'%PDF-fixture']) as fetch, \
             patch('exam_runtime.subprocess.run') as extract, \
             patch('exam_runtime.pdf_pages', return_value={'pages': []}):
            extract.return_value.returncode = 0
            extract.return_value.stdout = '1. Тип 1 № 900001'.encode()
            result = self.exam.load({'value':MATH})
            self.assertEqual(result['problems'], ['900001'])
            self.assertEqual(fetch.call_args_list[1].args[0], MATH)
            self.assertEqual(fetch.call_args_list[2].args[0], MATH+'&print=true')
            self.assertEqual(fetch.call_args.args[0], MATH+'&pdf=true&print=true')
            self.assertEqual(fetch.call_args.kwargs['referer'], MATH+'&print=true')

    def test_missing_pdf_does_not_request_password_again_when_tasks_are_visible(self):
        main = b'<a href="/problem?id=900001">900001</a>'
        printable = b'<a href="/test?id=999999999991&amp;pdf=h&amp;print=true">Landscape</a>'
        with patch.object(self.exam,'fetch',side_effect=[ExamLoginRequired(),main,printable,ExamLoginRequired()]):
            with self.assertRaises(ExamPrintUnavailable):
                self.exam.load({'value':MATH})

    def test_explicit_numbered_pdf_url_is_preserved(self):
        link = MATH + '&print=true&udiff=1&pdf=h&num=true&tt=&td='
        with patch.object(self.exam, 'read_variant_pdf', return_value=(b'%PDF-fixture',[{'number':1,'id':'900001'}])) as read, \
             patch('exam_runtime.pdf_pages', return_value={'pages': []}):
            self.assertEqual(self.exam.load({'value':link})['problems'], ['900001'])
            read.assert_called_once_with(link, '999999999991')

    def test_unnumbered_pdf_keeps_problem_ids_from_the_variant(self):
        main = ('<a href="/problem?id=1">Navigation</a>'
                '<div>Тип 1&nbsp;№&nbsp;<a href="/problem?id=900001">900001</a></div>'
                '<div>Тип <b>2</b> № <a href="/problem?id=900002">900002</a></div>'
                '<a href="/problem?id=999">Related task</a>').encode()
        with patch.object(self.exam, 'fetch', side_effect=[b'%PDF-fixture', main, main]), \
             patch('exam_runtime.subprocess.run') as extract, \
             patch('exam_runtime.pdf_pages', return_value={'pages': []}):
            extract.return_value.returncode = 0
            extract.return_value.stdout = 'Вариант № 999999999991\n1. Условие 2. Условие'.encode()
            result = self.exam.load({'value':MATH})
            self.assertEqual(result['problems'], ['900001','900002'])
            self.assertEqual(result['positions'], [1,2])
            self.assertEqual(self.exam.problem_ids({'subject':'math-ege','variant':'999999999991','withPositions':True}),
                             [{'number':1,'id':'900001'},{'number':2,'id':'900002'}])

    def test_http_import_returns_a_machine_readable_login_request(self):
        ws = Workspace(self.folder)
        self.addCleanup(ws.db.close)
        self.addCleanup(ws.core.col.close)
        server = Server(('127.0.0.1', 0), Handler)
        self.addCleanup(server.server_close)
        server.workspace = ws
        server.hosts = {'127.0.0.1'}
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        with patch.object(ws.exam,'fetch',return_value='<html>Необходимо войти</html>'.encode()):
            req = Request(f'http://127.0.0.1:{server.server_port}/api',
                          json.dumps({'action':'exam-import','payload':{'value':MATH}}).encode(),
                          headers={'X-Study-Token':ws.token})
            with self.assertRaises(HTTPError) as cm:
                urlopen(req,timeout=2)
            with cm.exception as response:
                self.assertEqual(response.code,401)
                self.assertEqual(json.load(response)['code'],'exam-login-required')


if __name__ == '__main__':
    unittest.main()
