"""Pure validation and preview of Workweft Lite display layouts.

Only the finite card vocabulary below is executable. No file, project, agent
or network operations are available to a prompt.
"""

from dataclasses import dataclass
import re
from uuid import uuid4


CHARTS = {
    'comparison': ('任务完成率对比', '任务进度对比', '任务对比', '任务完成率比较', '完成率对比',
                   '任务完成率对比横条', '任务完成率横条图', '进度对比', '横条图', '条形图', 'comparison'),
    'distribution': ('项目覆盖分布', '项目覆盖环图', '项目覆盖环形图', '覆盖分布', '覆盖环图',
                     '环图', '环形图', 'distribution'),
    'resources': ('设备 CPU 负载', '设备负载', '设备负载对比', '设备CPU负载对比', '设备CPU负载比较',
                  '各设备CPU负载比较', 'CPU负载', 'CPU使用率', '设备CPU使用率', '资源负载', 'resources'),
    'trend': ('任务进度趋势', '任务完成率趋势', '任务进度曲线', '任务完成率曲线', '进度趋势',
              '任务完成率历史曲线', '单任务完成率历史曲线', '任务趋势', '进度曲线', '进度折线图',
              '趋势图', '折线图', 'trend'),
}
LABELS = {
    'projects': ('项目覆盖', '项目', '覆盖', 'projects'),
    'research': ('研究与证据', '研究', '研究报告', '报告', '证据', 'research'),
    'tasks': ('任务进度', '任务总览', '任务', '进度', '计算任务', 'tasks'),
    'devices': ('设备与连接', '设备', '硬件', 'devices'),
    'agents': ('Agent 观察', 'Agent观察中心', 'Agent', '观察', '会话', '智能体', 'agents'),
    'brief': ('项目简报', 'AI项目简报', 'AI简报', '简报', '摘要', 'brief'),
    **CHARTS,
}
BINDING_KIND = {'agents': 'agents', 'tasks': 'tasks', 'devices': 'devices',
                'comparison': 'tasks', 'trend': 'tasks', 'resources': 'devices'}
DEFAULTS = ('projects', 'research', 'tasks', 'devices')
KEY = re.compile(r'[a-z0-9-]{1,64}')


def _id(value):
    if not isinstance(value, str) or not KEY.fullmatch(value) or value in ('constructor', 'prototype'):
        raise ValueError('看板和卡片 ID 仅允许 1–64 位小写字母、数字和连字符')
    return value


def _title(value):
    if not isinstance(value, str) or not value.isprintable() or not 1 <= len(value.strip()) <= 50:
        raise ValueError('看板和卡片标题须为 1–50 个可见字符')
    return value.strip()


def validate_board(board, source_ids, bindings=None):
    """Normalize a single board and reject unknown fields and stale bindings."""
    if not isinstance(board, dict) or board.keys() != {'id', 'title', 'cards'}:
        raise ValueError('看板字段应为 id、title、cards')
    if not isinstance(board['cards'], list) or not 1 <= len(board['cards']) <= 18:
        raise ValueError('每块看板须有 1–18 张卡片')
    allowed = {k: set((bindings or {}).get(k, ())) for k in ('tasks', 'devices')}
    allowed['agents'] = set(source_ids)
    result = {'id': _id(board['id']), 'title': _title(board['title']), 'cards': []}
    seen = set()
    for card in board['cards']:
        if not isinstance(card, dict) or card.keys() != {'id', 'kind', 'title', 'width', 'source'}:
            raise ValueError('卡片字段应为 id、kind、title、width、source')
        key, kind, width, source = _id(card['id']), card['kind'], card['width'], card['source']
        if key in seen:
            raise ValueError('同一看板内卡片 ID 不可重复')
        seen.add(key)
        if not isinstance(kind, str) or kind not in LABELS:
            raise ValueError('无法识别卡片类型')
        if type(width) is not int or width not in (1, 2, 3):
            raise ValueError('卡片宽度须为 1、2 或 3 列')
        if not isinstance(source, str) or (source and source not in allowed.get(BINDING_KIND.get(kind), ())):
            raise ValueError('该卡片不能绑定此来源，请重新选择')
        result['cards'].append({**card, 'title': _title(card['title'])})
    return result


def _card(kind):
    return dict(id=uuid4().hex, kind=kind, title=LABELS[kind][0], width=1, source='')


# Match whole phrases. A recognized word in a project command is insufficient.
ALIASES = {label.replace(' ', '').lower(): kind for kind, labels in LABELS.items() for label in labels}
ALIASES.update({label + '图': kind for label, kind in ALIASES.items()
                if kind in CHARTS and not label.isascii() and not label.endswith('图')})
NAME = '(?:' + '|'.join(map(re.escape, sorted(ALIASES, key=len, reverse=True))) + ')'
SEPARATOR = r'(?:、|和|与|以及|及|\+|→|再看)'
CLAUSE = re.compile(
    rf'(?:请)?(?:帮我)?(?:先看|先|然后看|然后|再看|再|最后看|最后)?(?:把|将)?'
    rf'(只看|只显示|只保留|仅显示|仅保留|显示|展示|添加|增加|新增|复制|隐藏|不显示|置顶|置底)?'
    rf'({NAME}(?:{SEPARATOR}{NAME})*)(?:卡片)?(.*)')
WIDTH = re.compile(r'(?:并)?(?:改为|设为|占据|占满|占|为)?(整行|一行|全宽|满宽|[三3两二双2一单1]列)')
PLACE = re.compile(r'(?:并)?(?:放在|放到|移到|移动到|排在|放|在|排|移至)?'
                   rf'(置顶|最前面?|第一位?|首位|顶部|置底|最后面?|最后一位|末尾|底部|{NAME}(?:之)?[前后]面?)')
UNKNOWN = '只支持看板排版，请试试“任务对比和设备负载，进度趋势占整行”'


@dataclass
class _Step:
    kinds: list
    action: str = ''
    width: int = 0
    place: str = ''
    anchor: str = ''
    source: str = ''


def _binding(name, kind, sources, bindings):
    if (name[:1], name[-1:]) in [('「', '」'), ('“', '”'), ('"', '"')]:
        name = name[1:-1]
    catalog = BINDING_KIND.get(kind)
    if catalog in ('tasks', 'devices'):
        if not name or name not in (bindings or {}).get(catalog, ()):
            raise ValueError('请绑定本项目任务或当前设备的完整 ID')
        return name
    if catalog != 'agents':
        raise ValueError('此卡片不支持绑定来源')
    matches = {s['id'] for s in sources if name and name in (s['id'], s['title'])}
    if len(matches) != 1:
        raise ValueError('请绑定已选来源的完整标题或唯一 ID')
    return matches.pop()


def _parse(phrase, sources, bindings):
    text, bind, name = phrase.partition('绑定')
    match = CLAUSE.fullmatch(''.join(text.lower().split()))
    if not match:
        raise ValueError(UNKNOWN)
    verb, targets, tail = match.groups()
    kinds = [ALIASES[m] for m in re.findall(NAME, targets)]
    if len(kinds) != len(set(kinds)):
        raise ValueError('请用“复制”增加同类卡片')
    step = _Step(kinds)
    if verb in ('置顶', '置底'):
        tail = verb + tail
    elif verb:
        step.action = ('only' if verb.startswith(('只', '仅')) else
                       'hide' if verb in ('隐藏', '不显示') else
                       'copy' if verb == '复制' else 'show')
    while tail:
        if not step.width and (width := WIDTH.match(tail)):
            if width[1] in ('单列', '一列', '1列'):
                step.width = 1
            elif width[1] in ('双列', '两列', '二列', '2列'):
                step.width = 2
            else:
                step.width = 3
            tail = tail[width.end():]
        elif not step.place and (place := PLACE.match(tail)):
            tag = place[1]
            if tag in ('置顶', '最前', '最前面', '第一', '第一位', '首位', '顶部'):
                step.place = 'first'
            elif tag in ('置底', '最后', '最后面', '最后一位', '末尾', '底部'):
                step.place = 'last'
            else:
                step.anchor = ALIASES[re.match(NAME, tag)[0]]
                if step.anchor in kinds:
                    raise ValueError('不能相对于同一张卡片排序')
                step.place = 'before' if '前' in tag else 'after'
            tail = tail[place.end():]
        else:
            raise ValueError(UNKNOWN)
    if bind:
        if len(kinds) != 1:
            raise ValueError('每次只能为一张卡片绑定来源')
        step.source = _binding(name.strip(), kinds[0], sources, bindings)
    if step.action == 'hide' and (step.place or step.width or bind):
        raise ValueError('不能同时隐藏和设置同一张卡片')
    return step


def _apply(cards, step):
    selected = []
    for kind in step.kinds:
        matches = [c for c in cards if c['kind'] == kind]
        if len(matches) > 1:
            raise ValueError('有多张同类卡片，请在编辑器中选择具体卡片')
        if step.action == 'hide':
            if matches:
                cards.remove(matches[0])
            continue
        if step.action == 'copy':
            if not matches:
                raise ValueError('找不到要复制的卡片')
            card = dict(matches[0], id=uuid4().hex)
        else:
            card = matches[0] if matches else _card(kind)
        if step.source:
            card['source'] = step.source
        if step.width:
            card['width'] = step.width
        selected.append(card)
        if card not in cards:
            cards.append(card)
    if step.action == 'only':
        cards[:] = selected
    if not step.place:
        return
    for card in selected:
        cards.remove(card)
    if step.anchor:
        positions = [i for i, c in enumerate(cards) if c['kind'] == step.anchor]
        if len(positions) != 1:
            raise ValueError('相对排序需要一张明确的参照卡片')
        pos = positions[0] + (step.place == 'after')
    else:
        pos = 0 if step.place == 'first' else len(cards)
    cards[pos:pos] = selected


def propose_board(prompt, base, sources, bindings=None):
    """Return a detached draft. A plain list means 'only these, in order'."""
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 500:
        raise ValueError('请输入 1–500 字的排版要求')
    allowed = {s['id'] for s in sources}
    board = validate_board(base, allowed, bindings) if base is not None else {
        'id': uuid4().hex, 'title': '我的看板', 'cards': [_card(k) for k in DEFAULTS]}
    # Quoted source titles may contain punctuation and spaces.
    parts = ['']
    for token in re.findall(r'「[^」]*」|“[^”]*”|"[^"]*"|.', prompt, re.S):
        if token in '，,。；;\n':
            parts.append('')
        else:
            parts[-1] += token
    steps = [_parse(p.strip(), sources, bindings) for p in parts if p.strip()]
    if not steps:
        raise ValueError(UNKNOWN)
    # Chart lists may include widths. Keep legacy width edits and individual
    # chart edits additive, and never erase unmentioned cards for a move.
    if all(not (s.action or s.place or s.source) for s in steps):
        kinds = list(dict.fromkeys(kind for step in steps for kind in step.kinds))
        widths = [step for step in steps if step.width]
        if not widths or (len(kinds) > 1 and any(kind in CHARTS for kind in kinds)):
            steps = [_Step(kinds, 'only'), *widths]
    for step in steps:
        _apply(board['cards'], step)
    return validate_board(board, allowed, bindings)
