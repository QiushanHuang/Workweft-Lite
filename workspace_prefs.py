"""Small revisioned layout shared by clients of the local Workweft server."""

import json
import re
import time
from threading import Condition
from urllib.parse import parse_qs

def canonical_json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


MAX_BYTES = 64 * 1024
MAX_INTEGER = 2**53 - 1
KEY = re.compile(r'[A-Za-z0-9_.-]{1,96}')
RESERVED = {'__proto__', 'constructor', 'prototype'}
CHANNELS = ('tasks', 'projects', 'research', 'agents', 'history')
WRITES = {'/api/v1/observer': ('agents',), '/api/v1/projects': ('projects',)}


def _unique_keys(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError('重复的布局键')
    return result


def _validate(value, depth=0):
    if depth > 8:
        raise ValueError('布局层级过深')
    if isinstance(value, dict) and len(value) <= 512:
        for key, item in value.items():
            if key.startswith('volume:'):
                if (not re.fullmatch(r'volume:[A-Za-z0-9][A-Za-z0-9_.-]{0,95}', key)
                        or not isinstance(item, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,95}', item)):
                    raise ValueError('磁盘选择无效')
                continue
            if not KEY.fullmatch(key) or RESERVED.intersection(key.split('.')):
                raise ValueError('布局键无效')
            _validate(item, depth + 1)
    elif isinstance(value, list) and len(value) <= 512:
        for item in value:
            _validate(item, depth + 1)
    elif isinstance(value, str) and len(value) <= 512 and (not value or value.isprintable()):
        return
    elif isinstance(value, (int, float)) and abs(value) <= MAX_INTEGER:
        # Includes JSON booleans. NaN and infinity fail this comparison.
        return
    else:
        raise ValueError('布局值无效或过长')


def _decode(raw):
    data = json.loads(raw.decode('utf-8'), object_pairs_hook=_unique_keys)
    if (not isinstance(data, dict) or data.keys() != {'revision', 'preferences'}
            or type(data['revision']) is not int or not 0 <= data['revision'] <= MAX_INTEGER
            or not isinstance(data['preferences'], dict)):
        raise ValueError('需要版本号和布局对象')
    _validate(data['preferences'])
    return data


def _load(path):
    try:
        with path.open('rb') as stream:
            raw = stream.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError('布局文件过大')
        return _decode(raw)
    except FileNotFoundError:
        return {'revision': 0, 'preferences': {}}
    except (ValueError, RecursionError) as exc:
        # Never let an invalid local record be replaced by a revision-zero edit.
        raise OSError('无法读取布局') from exc


def _query(query):
    if not query:
        return None, 0, None, None
    params = parse_qs(query, strict_parsing=True, keep_blank_values=True, max_num_fields=4)
    if ('since' not in params or params.keys() - {'since', 'wait', 'changes', 'notes'}
            or any(len(values) != 1 for values in params.values())):
        raise ValueError('无效的布局查询')
    numbers = [params['since'][0]]
    if 'changes' in params:
        numbers.extend(params['changes'][0].split(','))
    if len(numbers) not in (1, 1 + len(CHANNELS)) or any(
            not re.fullmatch('[0-9]{1,16}', n) or int(n) > MAX_INTEGER for n in numbers):
        raise ValueError('无效的更新序号')
    wait = float(params.get('wait', ['0'])[0])
    if not 0 <= wait <= 15:
        raise ValueError('无效的等待时间')
    notes = params.get('notes', [None])[0]
    if notes is not None and not re.fullmatch('[0-9]{1,16}', notes):
        raise ValueError('无效的笔记序号')
    return int(numbers[0]), wait, tuple(map(int, numbers[1:])) or None, notes


class WorkspacePreferences:
    """One per HTTP service. Only layout changes are persisted across restarts."""

    def __init__(self, state, atomic_write):
        self.path = state / 'workspace.json'
        self.atomic_write = atomic_write
        self.condition = Condition()
        self.changes = dict.fromkeys(CHANNELS, 0)
        self.current = None
        self.notes = time.time_ns() // 1000

    def notify(self, path):
        # Automatic /refresh and read-only POSTs must not trigger another refresh.
        if path == '/api/v1/annotations':
            with self.condition:
                self.notes += 1
                self.condition.notify_all()
            return
        channels = WRITES.get(path)
        if channels:
            with self.condition:
                for key in channels:
                    self.changes[key] += 1
                self.condition.notify_all()

    def _snapshot(self):
        if self.current is None:
            self.current = _load(self.path)
        return self.current

    def read(self, query):
        since, wait, changes, notes = _query(query)

        def updated():
            current = self._snapshot()
            if (current['revision'] != since or (changes and changes != tuple(self.changes.values()))
                    or (notes is not None and notes != str(self.notes))):
                reply = dict(current, changes=self.changes.copy())
                if notes is not None:
                    reply['notes'] = str(self.notes)
                return reply

        # Check and sleep under the same lock used to publish. No polling timer.
        with self.condition:
            return self.condition.wait_for(updated, timeout=wait)

    def save(self, proposed):
        with self.condition:
            current = self._snapshot()
            if proposed['revision'] != current['revision']:
                return current, 409
            if canonical_json(proposed['preferences']) == canonical_json(current['preferences']):
                return current, 200
            saved = dict(proposed, revision=current['revision'] + 1)
            payload = canonical_json(saved).encode()
            if len(payload) > MAX_BYTES or saved['revision'] > MAX_INTEGER:
                raise ValueError('布局超限')
            self.atomic_write(self.path, payload)
            self.current = saved
            self.condition.notify_all()
            return saved, 200

    def serve(self, request, url):
        try:
            if request.command == 'GET':
                data = self.read(url.query)
                return request.send(204, b'') if data is None else request.send_json(data)
            if request.headers.get_content_type() != 'application/json':
                return request.send_json({'error': '需要 JSON 请求'}, 415)
            lengths = request.headers.get_all('Content-Length', [])
            if (url.query or 'Transfer-Encoding' in request.headers or len(lengths) != 1
                    or not re.fullmatch('[0-9]+', lengths[0])):
                raise ValueError('请求格式无效')
            length = int(lengths[0])
            if length > MAX_BYTES:
                return request.send_json({'error': '布局不得超过 64 KiB'}, 413)
            raw = request.rfile.read(length)
            if len(raw) != length:
                raise ValueError('布局数据不完整')
            result, status = self.save(_decode(raw))
            return request.send_json(result, status)
        except (ValueError, RecursionError):
            return request.send_json({'error': '布局版本、内容或参数无效'}, 400)
        except OSError:
            return request.send_json({'error': '布局暂时无法读取或保存'}, 503)
