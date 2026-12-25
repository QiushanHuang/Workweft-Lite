"""Local Workweft annotations. One shared snapshot clock and per-item write guards."""

from contextlib import closing
from datetime import datetime, timezone
import json
import os
import re
import sqlite3
from threading import Lock
from urllib.parse import parse_qs


MAX_BYTES = 256 * 1024
MAX_INT = 2**53 - 1
KINDS = ('highlight', 'comment', 'memo', 'task')
COLORS = ('yellow', 'mint', 'blue', 'pink')
TEXT_LIMITS = dict(scope=2048, title=512, route=2048, quote=10000, prefix=512, suffix=512, body=40000)
DEFAULTS = dict(quote='', prefix='', suffix='', body='', color='yellow', pinned=False, deleted=False, position=-1)
FIELDS = {*TEXT_LIMITS, 'kind', 'color', 'pinned', 'deleted', 'position'}
METADATA = {'id', 'revision', 'created_at', 'updated_at', 'expected_revision'}
UUID = re.compile(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}')
CONTROL = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]')
HASH = re.compile(r'#(?:/(?!/)|[A-Za-z][\w-]*(?=[/?#]|$))[^\s<>"\\]*')


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError('重复的注释字段')
    return result


def _id(value):
    if not isinstance(value, str) or not UUID.fullmatch(value):
        raise ValueError('请使用小写 UUID v4 作为注释 ID')
    return value


def _scope(value):
    if not isinstance(value, str) or len(value) > TEXT_LIMITS['scope'] or CONTROL.search(value):
        raise ValueError('注释范围无效')
    prefix, _, key = value.partition(':')
    if (value == 'global' or prefix in ('asset', 'task') and key and not re.search(r'\s', key)
            or prefix == 'route' and HASH.fullmatch(key)):
        return value
    raise ValueError('注释范围须为 global、task:ID、asset:ID 或 route:#路径')


def _validate(item):
    if item.get('kind') not in KINDS or item['color'] not in COLORS:
        raise ValueError('注释类型或颜色无效')
    if type(item['pinned']) is not bool or type(item['deleted']) is not bool:
        raise ValueError('pinned 和 deleted 须为布尔值')
    if type(item['position']) is not int or not -1 <= item['position'] <= MAX_INT:
        raise ValueError('position 须为 -1 或非负整数')
    for key, limit in TEXT_LIMITS.items():
        text = item.get(key)
        if not isinstance(text, str) or len(text) > limit or CONTROL.search(text):
            raise ValueError(f'{key} 须为不超过 {limit} 字的有效文本')
    _scope(item['scope'])
    if not HASH.fullmatch(item['route']):
        raise ValueError('route 须为站内 # 路由')
    if not item['title'].strip():
        raise ValueError('请填写来源标题')
    if item['kind'] == 'highlight':
        if not item['quote'].strip():
            raise ValueError('高亮须保留选中的原文')
    elif not item['body'].strip():
        raise ValueError('请填写批注或备忘正文')


def _item(row):
    return dict(row, pinned=bool(row['pinned']), deleted=bool(row['deleted']))


def _number(value, maximum=MAX_INT):
    if not re.fullmatch('[0-9]{1,16}', value) or int(value) > maximum:
        raise ValueError('查询数字超出范围')
    return int(value)


def _params(query):
    params = parse_qs(query, keep_blank_values=True, strict_parsing=True, max_num_fields=5, errors='strict')
    if any(len(values) != 1 for values in params.values()):
        raise ValueError('重复的查询参数')
    return {key: values[0] for key, values in params.items()}


def _page(db, params, revision):
    """Only metadata crosses the HTTP boundary for MCP discovery."""
    if 'limit' not in params or params.keys() - {'kind', 'scope', 'limit', 'offset', 'include_deleted'}:
        raise ValueError('无效的注释查询')
    limit = _number(params['limit'], 50)
    offset = _number(params.get('offset', '0'))
    if not limit or params.get('include_deleted', '0') not in ('0', '1'):
        raise ValueError('请核对分页与回收站选项')
    filters, values = [], []
    if params.get('include_deleted') != '1':
        filters.append('deleted=0')
    if 'kind' in params:
        if params['kind'] not in KINDS:
            raise ValueError('无效的注释类型')
        filters.append('kind=?')
        values.append(params['kind'])
    if 'scope' in params:
        filters.append('scope=?')
        values.append(_scope(params['scope']))
    where = ' WHERE ' + ' AND '.join(filters) if filters else ''
    total = db.execute('SELECT COUNT(*) FROM annotations' + where, values).fetchone()[0]
    rows = db.execute('SELECT id, revision, scope, kind, title, color, pinned, deleted, updated_at '
                      'FROM annotations' + where + ' ORDER BY revision DESC LIMIT ? OFFSET ?',
                      [*values, limit, offset])
    return dict(revision=revision, total=total, offset=offset, limit=limit, items=[_item(row) for row in rows])


class AnnotationStore:
    def __init__(self, state):
        self.path = state / 'annotations.sqlite3'
        self._ready = False
        self._lock = Lock()

    def _setup(self):
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        try:
            os.fchmod(fd, 0o600)
        finally:
            os.close(fd)
        with closing(self._open()) as db, db:
            db.execute('''CREATE TABLE IF NOT EXISTS annotations (
                id TEXT PRIMARY KEY, revision INTEGER UNIQUE NOT NULL, created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL, kind TEXT NOT NULL, scope TEXT NOT NULL, title TEXT NOT NULL,
                route TEXT NOT NULL, quote TEXT NOT NULL, prefix TEXT NOT NULL, suffix TEXT NOT NULL,
                body TEXT NOT NULL, color TEXT NOT NULL, pinned INTEGER NOT NULL,
                deleted INTEGER NOT NULL, position INTEGER NOT NULL
            )''')

    def _open(self):
        db = sqlite3.connect(self.path.absolute().as_uri() + '?mode=rw', uri=True, timeout=5)
        db.row_factory = sqlite3.Row
        return db

    def connect(self):
        # A damaged notes file must not prevent the monitor itself from starting.
        with self._lock:
            if not self._ready:
                self._setup()
                self._ready = True
        return self._open()

    @staticmethod
    def _revision(db):
        # No physical delete. The newest item always carries the last committed change.
        return db.execute('SELECT COALESCE(MAX(revision), 0) FROM annotations').fetchone()[0]

    @staticmethod
    def _get(db, key):
        row = db.execute('SELECT * FROM annotations WHERE id=?', (key,)).fetchone()
        return _item(row) if row else None

    def read(self, query=''):
        params = _params(query)
        with closing(self.connect()) as db, db:
            db.execute('BEGIN')
            revision = self._revision(db)
            if params.keys() == {'id'}:
                item = self._get(db, _id(params['id']))
                if item is None:
                    raise KeyError('注释不存在')
                return dict(revision=revision, item=item)
            if params and params.keys() != {'since'}:
                return _page(db, params, revision)
            if params and _number(params['since']) == revision:
                return None
            rows = db.execute('SELECT * FROM annotations ORDER BY revision DESC')
            return dict(revision=revision, items=[_item(row) for row in rows])

    def save(self, data):
        if not isinstance(data, dict) or data.keys() - METADATA - FIELDS or not data.keys() & FIELDS:
            raise ValueError('需要一条注释或有效的注释修改字段')
        key = _id(data.get('id'))
        expected = data.get('expected_revision')
        if type(expected) is not int or not 0 <= expected <= MAX_INT:
            raise ValueError('expected_revision 须为非负整数')
        with closing(self.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            revision = self._revision(db)
            old = self._get(db, key)
            current = old['revision'] if old else 0
            conflict = dict(error=f'注释修订冲突，当前为 {current}，请读回该条记录后再修改',
                            revision=revision, item=old)
            if expected > current:
                return conflict, 409
            original = {k: old[k] for k in FIELDS} if old else DEFAULTS
            item = {**original, **{k: data[k] for k in FIELDS if k in data}}
            _validate(item)
            if old and item == original:
                return dict(revision=revision, item=old, changed=False), 200
            if expected != current:
                return conflict, 409
            if item['deleted'] or (old and old['deleted']):
                # Never overwrite the quote or body during removal, restoration or a stale edit.
                if not old or item != dict(original, deleted=not old['deleted']):
                    raise ValueError('移入回收站或恢复时请仅修改 deleted')
            if revision >= MAX_INT:
                raise OSError('注释修订已超限')
            now = datetime.now(timezone.utc).isoformat(timespec='microseconds')
            item.update(id=key, revision=revision + 1, created_at=old['created_at'] if old else now, updated_at=now)
            db.execute('''INSERT OR REPLACE INTO annotations (
                id, revision, created_at, updated_at, kind, scope, title, route, quote, prefix, suffix,
                body, color, pinned, deleted, position
            ) VALUES (
                :id, :revision, :created_at, :updated_at, :kind, :scope, :title, :route, :quote, :prefix,
                :suffix, :body, :color, :pinned, :deleted, :position
            )''', item)
            return dict(revision=revision + 1, item=item, changed=True), 200

    def serve(self, request, url):
        # Host and POST Origin are checked by the dashboard before dispatch.
        if (request.headers.get('Sec-Fetch-Site') in ('cross-site', 'same-site')
                or ('Origin' in request.headers and request.headers.get_all('Origin') != [
                    'http://' + request.headers['Host']])):
            return request.send_json({'error': '请从本机同源工作区访问注释'}, 403)
        try:
            if request.command == 'GET':
                data = self.read(url.query)
                return request.send(204, b'') if data is None else request.send_json(data)
            if request.headers.get_content_type() != 'application/json':
                return request.send_json({'error': '需要 JSON 请求'}, 415)
            lengths = request.headers.get_all('Content-Length', [])
            if (url.query or 'Transfer-Encoding' in request.headers or len(lengths) != 1
                    or not re.fullmatch('[0-9]{1,16}', lengths[0])):
                raise ValueError('请求格式无效')
            length = int(lengths[0])
            if length > MAX_BYTES:
                return request.send_json({'error': '单条注释请求不得超过 256 KiB'}, 413)
            raw = request.rfile.read(length)
            if len(raw) != length:
                raise ValueError('注释数据不完整')
            body = json.loads(raw.decode('utf-8'), object_pairs_hook=_unique)
            result, status = self.save(body)
            if result.get('changed'):
                request.server.workspace.notify(url.path)
            return request.send_json(result, status)
        except KeyError:
            return request.send_json({'error': '注释不存在'}, 404)
        except (UnicodeError, json.JSONDecodeError, RecursionError):
            return request.send_json({'error': '注释数据格式无效'}, 400)
        except ValueError as exc:
            return request.send_json({'error': str(exc)}, 400)
        except (OSError, sqlite3.Error):
            return request.send_json({'error': '暂时无法读取或保存本机注释'}, 503)
