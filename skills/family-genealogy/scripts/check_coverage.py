"""Offline accounting only. Never print input values or persist ledgers."""
import json
import re
import sys
from collections import Counter, defaultdict

CHECKED = {'candidate', 'no_match', 'rejected', 'text_only'}
OPEN = {'blocked', 'deferred'}


def require(condition):
    if not condition:
        raise ValueError


def unique_object(items):
    obj = dict(items)
    require(len(obj) == len(items))
    return obj


def token(value):
    return isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9_-]{1,128}', value)


def index(doc, field):
    require(isinstance(doc, dict) and set(doc) == {'snapshot', 'track', 'rows'})
    require(token(doc['snapshot']) and doc['track'] in ('portrait', 'work'))
    require(isinstance(doc['rows'], list))
    result = {}
    for row in doc['rows']:
        require(isinstance(row, dict) and set(row) == {'id', field})
        key, value = row['id'], row[field]
        require(token(key) and key not in result and token(value))
        result[key] = value
    return result


def audit(data):
    require(isinstance(data, list) and len(data) == 2)
    roster, ledger = data
    branches = index(roster, 'branch')
    results = index(ledger, 'result')
    require(all(roster[k] == ledger[k] for k in ('snapshot', 'track')))
    require(results.keys() <= branches.keys())
    require(set(results.values()) <= CHECKED | OPEN)
    require(roster['track'] == 'portrait' or 'text_only' not in results.values())

    groups = defaultdict(Counter)
    total = Counter()
    for key, branch in branches.items():
        outcome = results.get(key, 'missing')
        for counts in (total, groups[branch]):
            counts['eligible'] += 1
            counts['checked'] += int(outcome in CHECKED)
            counts[outcome] += 1
    # Branches follow first appearance in the roster. Never echo input labels.
    complete = bool(branches) and total['checked'] == len(branches)
    return {'complete': complete, 'total': total, 'branches': list(groups.values())}


def main():
    try:
        report = audit(json.load(sys.stdin, object_pairs_hook=unique_object))
    except (ValueError, RecursionError):
        print('Invalid roster or ledger. Check schema, revision and unique keys.', file=sys.stderr)
        return 2
    print(json.dumps(report, sort_keys=True))
    return 0 if report['complete'] else 1


if __name__ == '__main__':
    sys.exit(main())
