"""Synthetic checks for the offline coverage command."""
import json
from pathlib import Path
import subprocess
import sys
import unittest


class Coverage(unittest.TestCase):
    def setUp(self):
        self.roster = dict(snapshot='revX', track='portrait', rows=[
            dict(id='stubA', branch='groupA'), dict(id='stubB', branch='groupB')])
        self.ledger = dict(snapshot='revX', track='portrait', rows=[
            dict(id='stubA', result='text_only'), dict(id='stubB', result='candidate')])

    def check(self, code, payload=None):
        proc = subprocess.run(
            [sys.executable, '-IB', str(Path(__file__).with_name('check_coverage.py'))],
            input=payload or json.dumps([self.roster, self.ledger]),
            capture_output=True, text=True, timeout=5)
        self.assertEqual(proc.returncode, code)
        for marker in ('stub', 'groupA', 'groupB', 'revX', 'Traceback'):
            self.assertNotIn(marker, proc.stdout + proc.stderr)
        if code != 2:
            return json.loads(proc.stdout)

    def test_exact(self):
        self.ledger['rows'].reverse()
        report = self.check(0)
        self.assertEqual(report['branches'][0]['text_only'], 1)
        self.assertEqual(report['total']['checked'], 2)

    def test_duplicate_masks_gap(self):
        self.ledger['rows'][1] = self.ledger['rows'][0]
        self.check(2)

    def test_duplicate_roster(self):
        self.roster['rows'][1]['id'] = 'stubA'
        self.check(2)

    def test_new_branch(self):
        self.roster['rows'].append(dict(id='stubC', branch='groupC'))
        self.assertEqual(self.check(1)['branches'][2]['missing'], 1)

    def test_incomplete(self):
        for result in ('blocked', 'deferred'):
            self.ledger['rows'][0]['result'] = result
            self.assertEqual(self.check(1)['total']['checked'], 1)

    def test_empty(self):
        self.roster['rows'] = self.ledger['rows'] = []
        self.assertFalse(self.check(1)['complete'])

    def test_stale(self):
        self.ledger['snapshot'] = 'revY'
        self.check(2)

    def test_wrong_track(self):
        self.ledger['track'] = 'work'
        self.check(2)
        self.roster['track'] = 'work'
        self.check(2)
        self.ledger['rows'][0]['result'] = 'no_match'
        self.check(0)

    def test_unexpected_id(self):
        self.ledger['rows'][0]['id'] = 'stubC'
        self.check(2)

    def test_reject_extra_data(self):
        self.ledger['rows'][0]['note'] = 'stubSecret'
        self.check(2)
        self.check(2, '{"stub":1,"stub":2}')
        self.check(2, 'stubMalformed')


if __name__ == '__main__':
    unittest.main()
