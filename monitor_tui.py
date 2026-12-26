"""Keyboard and plain-text views of Workweft Lite's v1 snapshots."""
import curses
import math
import os
import queue
import re
import sys
import threading
import time
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional


NA = '—'
STATES = dict(complete='已覆盖', partial='部分覆盖', zero='零完成', running='运行中',
              queued='排队', failed='有失败', unknown='未核实')
BASE_SIGNALS = (('running', 'R', '运行'), ('queued', 'Q', '排队'), ('failed', 'F', '失败'))


def signals(task):
    return BASE_SIGNALS


QUALITY = dict(fresh='采集时新近', stale='旧观测', unknown='未观测')
ROLES = dict(reported='已上报', no_signal='无活动信号', batch_finished='批次结束',
             updated='已汇总', unknown='未核实')


def parse_interval(value):
    """Parse an interval in seconds, including 5s, 10min, 1h and off."""
    value = str(value).strip().lower()
    if value in ('0', 'off', '关闭'):
        return 0
    match = re.fullmatch(r'(\d+)\s*(s|m|min|h)?', value)
    if match:
        seconds = int(match[1]) * {'m': 60, 'min': 60, 'h': 3600}.get(match[2], 1)
        if 1 <= seconds <= 86400:
            return seconds
    raise ValueError('请使用 1 秒至 24 小时的间隔，例如 5s、10min、1h，或 0 关闭')


def show(value, default=NA):
    if value is None or value == '':
        return default
    return ''.join(char if char.isprintable() else ' ' for char in str(value))


def char_width(char):
    if unicodedata.combining(char):
        return 0
    return 2 if unicodedata.east_asian_width(char) in ('W', 'F') else 1


def display_width(text):
    return sum(char_width(char) for char in text)


def clip(text, limit):
    used = 0
    for index, char in enumerate(text):
        used += char_width(char)
        if used > limit:
            return text[:index]
    return text


def pad(text, width):
    return text + ' ' * max(0, width - display_width(text))


def num(value):
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (ValueError, TypeError, OverflowError):
        return None


def count(value):
    value = num(value)
    return f'{value:g}' if value is not None else NA


def percent(value):
    value = num(value)
    return f'{value:.1f}%' if value is not None else NA


def byte_size(value):
    value = num(value)
    if value is None:
        return NA
    for unit in ('B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'):
        if abs(value) < 1024 or unit == 'PiB':
            return f'{value:.3g} {unit}'
        value /= 1024


def timestamp(value, *, compact=False):
    if not value:
        return NA
    try:
        moment = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return moment.astimezone().strftime('%m-%d %H:%M:%S' if compact else '%Y-%m-%d %H:%M:%S %z')
    except (OSError, ValueError, OverflowError):
        return show(value)


def gap(seconds):
    seconds = int(max(0, seconds))
    if seconds >= 86400:
        return f'{seconds // 86400}d {(seconds % 86400) // 3600}h'
    if seconds >= 3600:
        return f'{seconds // 3600}h {(seconds % 3600) // 60}m'
    if seconds >= 60:
        return f'{seconds // 60}m {seconds % 60}s'
    return f'{seconds}s'


def observed(record):
    record = record or {}
    when = record.get('observed_at')
    quality = record.get('quality') or 'unknown'
    age = num(record.get('age_seconds'))
    if when:
        try:
            age = time.time() - datetime.fromisoformat(when.replace('Z', '+00:00')).timestamp()
        except (ValueError, AttributeError, OSError, OverflowError):
            pass
    age_text = f' · {gap(age)}前' if age is not None else ''
    return f'{timestamp(when)}{age_text} · {QUALITY.get(quality, show(quality))}'


def objects(items):
    return [item for item in items if isinstance(item, dict)] if isinstance(items, list) else []


def lookup(items, key):
    return next((item for item in objects(items) if str(item.get('id')) == str(key)), None)


def title(record):
    return ('本地规划 · ' if record.get('local_plan') else '') + show(record.get('title') or record.get('id'))


def group_title(group):
    return ' · '.join(part for part in (title(group), show(group.get('subtitle'), '')) if part)


def progress(item):
    done = count(item.get('done'))
    return done + '/' + count(item['target']) if item.get('target') is not None else done


def cell_signals(item, task):
    return ' '.join(f'{letter}{count(item[key])}' for key, letter, _ in signals(task)
                    if (num(item.get(key)) or 0) > 0)


def cell_text(item, task):
    if item is None:
        return NA
    return ' '.join(filter(None, [progress(item), cell_signals(item, task)]))


def progress_text(task, value):
    label = show(task.get('progress_label') or '进度')
    unit = show(task.get('unit_label'), '')
    return f'{label} {value}' + (f' {unit}' if unit else '')


def total_count(items, key):
    values = [num(item.get(key)) for item in items]
    return count(sum(values)) if values and None not in values else NA


def total_progress(items):
    return total_count(items, 'done') + '/' + total_count(items, 'target')


def signal_totals(items, task):
    return '  '.join(f'{letter} {total_count(items, key)}' for key, letter, _ in signals(task))


def totals(items, task):
    return progress_text(task, total_progress(items)) + '   ' + signal_totals(items, task)


def state(item, task):
    value = item.get('state', 'unknown')
    return STATES.get(value, show(value))


def is_slurm(device):
    return device.get('kind') == 'Slurm'


def has_resources(device):
    return not is_slurm(device)


def device_by_name(snapshot, name):
    name = str(name).strip().casefold()
    devices = objects(snapshot.get('devices'))
    for key in ('id', 'alias', 'title'):
        for device in devices:
            if name and str(device.get(key) or '').casefold() == name:
                return device
    raise ValueError('找不到设备 ' + show(name) + '。可选 ' +
                     ', '.join(show(device.get('id')) for device in devices))


@dataclass
class Line:
    text: str
    target: tuple = ()
    tone: str = ''
    pieces: tuple = ()  # Matrix cells have independent colors and selection.
    section: str = ''
    cells: tuple = ()  # Visible matrix coordinates and their drill-down targets.
    spans: tuple = ()  # Styled text within one selectable row.


@dataclass
class Page:
    title: str
    info: list = field(default_factory=list)
    lines: list = field(default_factory=list)
    mode: str = 'read'
    columns: int = 0
    hint: str = ''


@dataclass
class View:
    path: tuple = ('home',)
    cursor: int = 0
    column: int = 0
    scroll: int = 0
    focus: str = ''
    origin: str = ''
    zoom: bool = False
    panels: dict = field(default_factory=dict)
    query: str = ''
    sort: str = 'cpu_percent'
    matrix_initialized: bool = False


def matrix(group, task, view, width=None, selecting=True):
    task_id = task.get('id')
    items = objects(group.get('items'))
    rows = [str(row) for row in (group.get('rows') or [])]
    cols = [str(col) for col in (group.get('columns') or [])]
    index = {(str(item.get('row')), str(item.get('column'))): item for item in items}
    page = Page(group_title(group), mode='matrix', columns=len(cols))
    if not rows or not cols:
        page.lines.append(Line('矩阵尚无坐标'))
        return page
    cursor = max(0, min(view.cursor, len(rows) - 1))
    column = max(0, min(view.column, len(cols) - 1))
    if selecting and not view.matrix_initialized:
        if (rows[cursor], cols[column]) not in index:
            first = next(((r, c) for r, row in enumerate(rows) for c, col in enumerate(cols)
                          if (row, col) in index), None)
            if first is not None:
                view.cursor, view.column = cursor, column = first
        view.matrix_initialized = (rows[cursor], cols[column]) in index
    axes = show(group.get('row_label')) + '\\' + show(group.get('column_label'))
    row_width = max(map(display_width, [axes, *rows])) + 2
    stride = max(map(display_width, [*cols, *(cell_text(item, task) for item in items), NA])) + 2
    slots = len(cols) if width is None else max(1, (width - row_width) // stride)
    start = max(0, column - slots + 1)
    visible = cols[start:start + slots]
    header = pad(axes, row_width) + ''.join(pad(show(value), stride) for value in visible)
    if slots < len(cols):
        page.info.append(f'列 {start + 1}–{start + len(visible)}/{len(cols)} · ← → 移动')
    page.info.append(header.rstrip())
    for row_number, row in enumerate(rows):
        pieces = [(pad(show(row), row_width), 'heading', False)]
        cells = []
        for offset, col in enumerate(visible, start):
            item = index.get((row, col))
            pieces.append((pad(cell_text(item, task), stride), (item or {}).get('state', ''),
                           selecting and row_number == cursor and offset == column))
            cells.append((offset, ('cell', task_id, group.get('id'), item.get('id')) if item else ()))
        target = index.get((row, cols[column]))
        link = ('cell', task_id, group.get('id'), target.get('id')) if target else ()
        page.lines.append(Line(''.join(piece[0] for piece in pieces).rstrip(), link,
                               pieces=tuple(pieces), cells=tuple(cells)))
    chosen = index.get((rows[cursor], cols[column]))
    detail = '作业'
    page.hint = (f'{show(group.get("row_label"))} {show(rows[cursor])} · {show(group.get("column_label"))} '
                 f'{show(cols[column])} · ' + (f'{state(chosen, task)} · Enter 查看{detail}' if chosen else '此坐标无条目'))
    return page


def task_group(task, group, view, width=None, selecting=True):
    if group.get('kind') == 'matrix':
        page = matrix(group, task, view, width, selecting)
        page.info.insert(0, '  '.join(f'{letter} {label}' for _, letter, label in signals(task)))
    else:
        page = Page(group_title(group), mode='menu')
        for item in objects(group.get('items')):
            page.lines.append(Line(title(item) + '   ' + cell_text(item, task) + '   ' + state(item, task),
                                   ('cell', task.get('id'), group.get('id'), item.get('id')),
                                   item.get('state', '')))
    items = objects(group.get('items'))
    measure = title(task) + ' · 本组   ' + progress_text(task, total_progress(items))
    counts = signal_totals(items, task)
    summary = measure + '   ' + counts
    labels = [measure, counts] if width is not None and display_width(summary) > width else [summary]
    if selecting and task.get('description'):
        labels.append('全任务 · ' + show(task['description']))
    page.info[0:0] = [*labels, '上游检查  ' + observed(task.get('observation'))]
    return page


def queue_count(device, count_key, items_key):
    value = device.get(count_key)
    if value is None:
        listed = objects(device.get(items_key))
        return len(listed) if listed else None
    return value


def device_summary(device):
    segments = [title(device)]
    if is_slurm(device) or device.get('kind') == 'Studio':
        segments += ['运行 ' + count(queue_count(device, 'running_jobs', 'jobs')),
                     '排队 ' + count(queue_count(device, 'queued', 'pending_jobs'))]
    if has_resources(device):
        metrics = device.get('telemetry') or {}
        gpus = objects(metrics.get('gpus'))
        segments.append('CPU ' + percent(metrics.get('cpu_percent')))
        segments.append('GPU ' + ('/'.join(percent(gpu.get('percent')) for gpu in gpus) or NA))
        if (metrics.get('observation') or {}).get('quality') == 'stale':
            segments.append('旧采样')
        if metrics.get('error'):
            segments.append('采样失败')
    return '   '.join(segments)


def overview(snapshot, devices_only=False):
    page = Page('设备列表' if devices_only else '总览', mode='menu')
    if not devices_only:
        for task in objects(snapshot.get('tasks')):
            page.lines.append(Line(title(task) + '    上游 ' + observed(task.get('observation')), tone='heading'))
            for group in objects(task.get('groups')):
                items = objects(group.get('items'))
                page.lines.append(Line(f'{group_title(group)}   {len(items)} 项   {totals(items, task)}',
                                       ('group', task.get('id'), group.get('id'))))
        page.lines.append(Line('设备', tone='heading'))
    for device in objects(snapshot.get('devices')):
        page.lines.append(Line(device_summary(device), ('device', device.get('id'))))
    return page


def bar(value, width):
    value = num(value)
    if value is None:
        return '·' * width
    used = round(max(0, min(100, value)) * width / 100)
    # A real dot pattern survives terminals which rasterize light shade (░)
    # as a uniform translucent rectangle. The filled block keeps a thin tick.
    return '▉' * used + '⣿' * (width - used)


def usage_line(label, data, width):
    used, total = num(data.get('used_bytes')), num(data.get('total_bytes'))
    used_percent = used / total * 100 if total and used is not None else None
    return Line(f'{pad(label, 6)} {bar(used_percent, width)} {percent(used_percent):>6}   '
                f'{byte_size(used)} / {byte_size(total)}')


def history_bar(samples, key):
    blocks = '▁▂▃▄▅▆▇█'
    output = []
    for sample in samples:
        value = num(sample.get(key))
        output.append('·' if value is None else blocks[round(max(0, min(100, value)) * 7 / 100)])
    return ''.join(output)


def core_lines(values, width):
    per_line = max(1, min(10, ((width or 100) - 8) // 13))
    lines = []
    for start in range(0, len(values), per_line):
        readings = [f'#{n} {percent(value)}' for n, value in enumerate(values[start:start + per_line], start)]
        lines.append(Line('  '.join(readings)))
    return lines


def resource_lines(device, width):
    metrics = device.get('telemetry') or {}
    meter = max(5, min(20, (width or 100) // 6))
    lines = [Line('系统资源    观测 ' + observed(metrics.get('observation')), tone='heading')]
    if metrics.get('error'):
        lines.append(Line('最近采样错误    ' + show(metrics['error']), tone='error'))
    cpu = metrics.get('cpu_percent')
    core_count = device.get('logical_cpus') or metrics.get('logical_cpus')
    core_summary = f'   {count(core_count)} 逻辑核' if core_count is not None else ''
    model = '   ' + show(metrics['cpu_model']) if metrics.get('cpu_model') else ''
    lines.append(Line(f'CPU    {bar(cpu, meter)} {percent(cpu):>6}{core_summary}{model}'))
    gpus = objects(metrics.get('gpus'))
    for gpu in gpus or [{}]:
        value = gpu.get('percent')
        name = show(gpu.get('name'), '')
        memory = ''
        if gpu.get('memory_used_bytes') is not None or gpu.get('memory_total_bytes') is not None:
            label = '共享内存' if gpu.get('memory_kind') == 'shared' else '显存'
            memory = '   ' + label + ' ' + byte_size(gpu.get('memory_used_bytes'))
            if gpu.get('memory_total_bytes') is not None:
                memory += ' / ' + byte_size(gpu['memory_total_bytes'])
        lines.append(Line(f'GPU    {bar(value, meter)} {percent(value):>6}   {name}{memory}'.rstrip()))
    lines.append(usage_line('内存', metrics.get('memory') or {}, meter))
    disk = metrics.get('disk') or {}
    disk_line = usage_line('磁盘', disk, meter)
    disk_line.text += '   ' + show(disk.get('path'))
    lines.append(disk_line)
    network = metrics.get('network_io') or {}
    lines.append(Line(f'网络   {show(network.get("interface"))}   '
                      f'↓ {byte_size(network.get("rx_bytes_s"))}/s    ↑ {byte_size(network.get("tx_bytes_s"))}/s'))
    load = metrics.get('load_avg')
    if not isinstance(load, (list, tuple)):
        load = [metrics.get('load_1m'), None, None]
    lines.append(Line('负载   1 / 5 / 15 min    ' + '  '.join(count(value) for value in load)))
    per_cpu = metrics.get('per_cpu_percent') or []
    if per_cpu and width:
        lines.append(Line(f'各核负载 · {len(per_cpu)} 核   Enter 展开', ('cores', device['id'])))
    history = objects(metrics.get('history'))
    if history:
        recent = history[-max(1, min(len(history), (width or 88) - 12)):]
        lines.append(Line(f'趋势 · {len(recent)} 次采样    {timestamp(recent[0].get("observed_at"))}'
                          f' → {timestamp(recent[-1].get("observed_at"))}', tone='heading'))
        for label, key in [('CPU', 'cpu_percent'), ('GPU', 'gpu_percent'), ('内存', 'memory_percent')]:
            lines.append(Line(f'{pad(label, 6)} {history_bar(recent, key)}'))
    else:
        lines.append(Line('趋势   尚无历史采样', tone='muted'))
    processes = objects(metrics.get('processes'))
    lines.append(Line('进程       PID      CPU%         RSS   名称', tone='heading'))
    for process in processes:
        lines.append(Line(f'{show(process.get("pid")):>14} {percent(process.get("cpu_percent")):>9}'
                          f' {byte_size(process.get("rss_bytes")):>11}   {show(process.get("name"))}'))
    if not processes:
        lines.append(Line('尚无进程采样', tone='muted'))
    if per_cpu and width is None:
        lines.append(Line('各核负载', tone='heading'))
        lines.extend(core_lines(per_cpu, None))
    return lines


def queue_job_text(device, job, *, compact):
    name = job.get('task') or job.get('reported_name')
    if job.get('last_step') is not None:
        name = f'{show(name)}  {show(job["last_step"])}/{show(job.get("target_step"))}'
    return ('  ' if compact else '   ').join(filter(None, (
        show(job.get('id')), show(job.get('state')), show(name, ''), show(job.get('location'), ''))))


def queue_lines(device):
    lines = []
    for label, count_key, key in [('运行', 'running_jobs', 'jobs'), ('排队', 'queued', 'pending_jobs')]:
        listed = objects(device.get(key))
        amount = queue_count(device, count_key, key)
        lines.append(Line(f'{label} {count(amount)}    已列 {len(listed)} 个作业 ID',
                          tone='heading', section=key))
        for job in listed:
            text = queue_job_text(device, job, compact=False)
            lines.append(Line(text, ('queue_job', device.get('id'), str(job.get('id')))))
    return lines


def queue_position(page, key):
    for i, line in enumerate(page.lines):
        if line.section == key:
            for j in range(i + 1, len(page.lines)):
                if page.lines[j].section:
                    break
                if page.lines[j].target:
                    return j
            return i
    return None


def role_summary(role, width=None):
    name, filename = title(role), show(role.get('name'))
    status = ('PID ' + show(role['pid']) if role.get('pid') is not None
              else ROLES.get(role.get('state'), show(role.get('state'))))
    full = f'{name}  {filename}  {status}'
    if width is None or display_width(full) <= width:
        return full
    room = width - display_width(status) - 2
    filename_room = room - display_width(name) - 2
    if filename_room >= 3:
        return name + '  ' + clip(filename, filename_room - 1) + '…  ' + status
    if room >= 2:
        return clip(name, room - 1) + '…  ' + status
    return status


def device_page(device, width, *, height=None, captured=None):
    network = device.get('network') or {}
    seen = network.get('observation') or device.get('connection_observation') or device.get('observation')
    connection = network.get('connection') or device.get('connection')
    labels = dict(local='本机', reported='上报可达', error='上轮连接失败', unknown='未观测')
    route = network.get('route') or device.get('route')
    info = [f'{show(device.get("alias") or device.get("id"))}   {show(device.get("kind"))}'
            f'   {show(route)}   {labels.get(connection, "未观测")}']
    page = Page('设备 · ' + title(device), info)
    if is_slurm(device):
        page.info.append('调度观测  ' + observed(device.get('observation')))
        page.info.append('运行 ' + count(queue_count(device, 'running_jobs', 'jobs'))
                         + '    排队 ' + count(queue_count(device, 'queued', 'pending_jobs')))
        page.lines.extend(queue_lines(device))
        return page
    page.info.append('连接观测  ' + observed(seen))
    if has_resources(device):
        if width is None:
            page.lines.extend(resource_lines(device, None))
        else:
            page.lines.extend(preview_resources(device, width, height or 18, captured))
    roles = objects(device.get('roles'))
    if roles:
        page.lines.append(Line('脚本职责', tone='activity'))
    for role in roles:
        page.lines.append(Line(role_summary(role, width),
                               ('role', device.get('id'), role.get('id')), 'activity'))
        page.lines.append(Line('  ' + show(role.get('local_path') or role.get('path')), tone='muted'))
    if device.get('kind') == 'Studio' or device.get('jobs') or device.get('pending_jobs'):
        page.lines.append(Line('作业 · 调度观测 ' + observed(device.get('observation')), tone='heading'))
        page.lines.extend(queue_lines(device))
    return page


def named_fields(record, fields):
    return [Line(pad(label, 12) + show(record.get(key))) for label, key in fields]


def item_name(group, item):
    if group.get('kind') != 'matrix':
        return title(item)
    return (f'{show(group.get("row_label"))} {show(item.get("row"))} · '
            f'{show(group.get("column_label"))} {show(item.get("column"))}')


def attempt_path(task, group, item, job):
    return ('job', task.get('id'), group.get('id'), item.get('id'), str(job.get('device')), str(job.get('id')))


def item_page(task, group, item):
    page = Page('条目 · ' + item_name(group, item),
                [title(task) + ' / ' + group_title(group),
                 '   '.join(filter(None, [state(item, task), progress_text(task, progress(item)),
                                          cell_signals(item, task), show(item.get('evidence'), '')])),
                 '上游检查  ' + (timestamp(item['checked_at']) if item.get('checked_at')
                                 else observed(task.get('observation')))], mode='menu')
    jobs = objects(item.get('jobs'))
    page.lines.append(Line(f'作业尝试 {len(jobs)}    ID · 设备 · 批次 · 状态', tone='heading'))
    for job in jobs:
        status = job.get('scheduler_state') or job.get('state') or job.get('status')
        force = '    批次 ' + show(job['batch']) if job.get('batch') is not None else ''
        path = attempt_path(task, group, item, job)
        page.lines.append(Line(f'{show(job.get("id"))}   {show(job.get("device"))}{force}'
                               f'   {show(status)}   {show(job.get("task"), "")}'.rstrip(), path))
    return page


def make_page(snapshot, view, width=None, *, height=None):
    path = view.path
    kind = path[0]
    if kind in ('home', 'devices'):
        return overview(snapshot, kind == 'devices')
    if kind == 'tasks':
        return task_picker(snapshot)
    if kind == 'help':
        return Page('按键', lines=[Line(text) for text in (
            'Tab / Shift+Tab   切换面板', 'z            放大或还原当前面板',
            '单击         打开条目、矩阵格或工具栏按钮', '滚轮         滚动指针下的面板',
            '↑ ↓ / k j    移动或滚动', '→ / l        从任务或设备列表进入预览',
            '← → / h l    选择矩阵列', 'Enter       打开当前条目',
            'n            下一个可打开的条目', '/           筛选进程或作业，留空清除',
            's            切换进程排序（CPU、内存、名称）', 'PgUp PgDn   翻页', 'Home End    首行或末行',
            't           选择任务', 'd / o       设备列表 / 总览', 'b / Esc     返回上一层', 'r           立即刷新',
            'i           修改自动读取间隔，如 5s、10min、0', '1 / 2       设备的运行 / 排队作业', 'q           退出')])
    missing = Page('记录已离开当前快照', ['按 b 返回上一层'])
    if kind in ('device', 'role', 'queue_job', 'cores', 'process'):
        device = lookup(snapshot.get('devices'), path[1])
        if not device:
            return missing
        if kind == 'process':
            tele = device.get('telemetry') or {}
            process = next((p for p in objects(tele.get('processes')) if str(p.get('pid')) == path[2]
                            and (len(path) == 3 or str(p.get('name')) == path[3])), None)
            if process is None:
                return missing
            return Page('进程 · ' + show(process.get('name')),
                        [title(device), '资源观测  ' + observed(tele.get('observation'))],
                        [Line('PID       ' + show(process.get('pid'))),
                         Line('CPU       ' + percent(process.get('cpu_percent')) + '   （每核 100%）'),
                         Line('驻留内存  ' + byte_size(process.get('rss_bytes')))])
        if kind == 'cores':
            values = (device.get('telemetry') or {}).get('per_cpu_percent') or []
            return Page('各核负载 · ' + title(device), lines=core_lines(values, width))
        if kind == 'device':
            return device_page(device, width, height=height, captured=snapshot.get('captured_at'))
        if kind == 'role':
            role = lookup(device.get('roles'), path[2])
            if not role:
                return missing
            return Page('脚本 · ' + title(role), ['观测  ' + observed(device.get('observation'))],
                        named_fields(role, [('职责', 'title'), ('脚本', 'name'), ('PID', 'pid'),
                                            ('本机路径', 'local_path')])
                        + [Line('状态        ' + ROLES.get(role.get('state'), show(role.get('state'))))])
        jobs = objects(device.get('jobs')) + objects(device.get('pending_jobs'))
        job = lookup(jobs, path[2])
        if not job:
            return missing
        lines = named_fields(job, [('作业 ID', 'id'), ('调度状态', 'state'), ('任务名称', 'task'),
                                  ('阶段', 'phase'), ('提交时间', 'submitted_at'), ('运行时长', 'elapsed'),
                                  ('节点 / 原因', 'location')])
        if 'last_step' in job:
            lines.append(Line('步数        ' + show(job['last_step']) + '/' + show(job.get('target_step'))))
        task = lookup(snapshot.get('tasks'), job.get('task_id'))
        for group in objects((task or {}).get('groups')):
            item = lookup(group.get('items'), job.get('cell_id'))
            if item:
                lines.append(Line('打开关联条目    ' + group_title(group) + ' · ' + item_name(group, item),
                                  ('cell', task.get('id'), group.get('id'), item.get('id'))))
                break
        info = [title(device)]
        return Page('调度作业 · ' + show(job.get('id')), info, lines)
    task = lookup(snapshot.get('tasks'), path[1])
    if kind == 'task_summary':
        return task_summary(task) if task else missing
    group = lookup((task or {}).get('groups'), path[2])
    if not group:
        return missing
    if kind == 'group':
        return task_group(task, group, view, width)
    item = lookup(group.get('items'), path[3])
    if not item:
        return missing
    if kind == 'cell':
        return item_page(task, group, item)
    job = next((job for job in objects(item.get('jobs')) if str(job.get('device')) == path[4]
                and str(job.get('id')) == path[5]), None)
    if not job:
        return missing
    fields = [('作业 ID', 'id'), ('设备', 'device'), ('任务', 'task'), ('批次', 'batch'),
              ('阶段', 'phase'), ('调度状态', 'state'), ('状态', 'status'),
              ('提交时间', 'submitted_at'), ('开始时间', 'started_at'), ('节点 / 原因', 'location'),
              ('运行时长', 'elapsed')]
    lines = named_fields(job, fields)
    lines.append(Line('证据时间    ' + timestamp(job.get('evidence_at'))))
    return Page('作业 · ' + show(job.get('id')), [group_title(group) + ' / ' + item_name(group, item)], lines)


def feed_status(snapshot):
    label = '合成演示' if snapshot.get('demo') else '本地规划' if snapshot.get('local_project') else '输入快照'
    return label + ' · ' + show(snapshot.get('project', {}).get('title', ''))


def check_snapshot(snapshot):
    if (not isinstance(snapshot, dict) or not isinstance(snapshot.get('tasks'), list)
            or not isinstance(snapshot.get('devices'), list)):
        raise ValueError('当前快照缺少任务或设备列表')
    return snapshot


def plain(snapshot, device_name=None):
    lines = ['计算任务监控    采集 ' + timestamp(snapshot.get('captured_at'))]
    if feed_status(snapshot):
        lines.append('来源    ' + feed_status(snapshot))
    if snapshot.get('collection_error'):
        lines.append('采集错误    ' + show(snapshot['collection_error']))
    if device_name:
        pages = [device_page(device_by_name(snapshot, device_name), None)]
    else:
        pages = []
        for task in objects(snapshot.get('tasks')):
            pages.append(task_summary(task))
            pages.extend(task_group(task, group, View(), selecting=False) for group in objects(task.get('groups')))
        pages.append(overview(snapshot, devices_only=True))
    for page in pages:
        lines.extend(['', page.title, *page.info, *(line.text for line in page.lines)])
    return '\n'.join(lines)


class Refresh:
    """Single in-flight read. One manual request may follow an in-flight poll."""

    def __init__(self, fetch):
        self.fetch = fetch
        self.results = queue.Queue()
        self.busy = False
        self.manual_pending = False

    def request(self, force):
        if self.busy:
            self.manual_pending |= force
            return
        self.busy = True

        def work():
            try:
                result = check_snapshot(self.fetch(force)), ''
            except Exception as error:
                result = None, f'{type(error).__name__} · {show(error)}'
            self.results.put(result)

        threading.Thread(target=work, name='task-monitor-read', daemon=True).start()

    def receive(self):
        try:
            result = self.results.get_nowait()
        except queue.Empty:
            return None
        self.busy = False
        if self.manual_pending:
            self.manual_pending = False
            self.request(True)
        return result


def wrap_page(page, width):
    if page.mode == 'read' and width >= 12:
        # Wrap paths and process names, retaining one keyboard target per entry.
        wrapped = []
        for line in page.lines:
            if display_width(line.text) <= width - 2:
                wrapped.append(line)
                continue
            rest = line.text
            while rest:
                continued = rest != line.text
                prefix = '  ' if continued else ''
                part = clip(rest, width - 2 - len(prefix))
                wrapped.append(Line(prefix + part, () if continued else line.target, line.tone,
                                    section='' if continued else line.section))
                rest = rest[len(part):]
        page.lines = wrapped
    return page


def normalize(page, view):
    view.cursor = min(max(0, view.cursor), max(0, len(page.lines) - 1))
    view.column = min(max(0, view.column), max(0, page.columns - 1))
    if page.mode == 'menu' and page.lines and not page.lines[view.cursor].target:
        choices = [i for i, line in enumerate(page.lines) if line.target]
        if choices:
            view.cursor = next((i for i in choices if i >= view.cursor), choices[-1])


def move(page, view, delta, actions_only=False):
    indices = [i for i, line in enumerate(page.lines) if line.target] if (
        actions_only or page.mode == 'menu') else list(range(len(page.lines)))
    if not indices:
        return
    if actions_only:
        view.cursor = next((i for i in indices if i > view.cursor), indices[0])
        return
    dest = max(0, min(len(page.lines) - 1, view.cursor + delta))
    if delta > 0:
        view.cursor = next((i for i in indices if i >= dest), indices[-1])
    else:
        view.cursor = next((i for i in reversed(indices) if i <= dest), indices[0])


@dataclass(frozen=True)
class Box:
    x: int
    y: int
    w: int
    h: int

    def contains(self, y, x):
        return self.x <= x < self.x + self.w and self.y <= y < self.y + self.h

    def columns(self, left):
        return (Box(self.x, self.y, left, self.h), Box(self.x + left, self.y, self.w - left, self.h))

    def rows(self, top):
        return (Box(self.x, self.y, self.w, top), Box(self.x, self.y + top, self.w, self.h - top))


@dataclass
class Pane:
    key: str
    title: str
    page: Page
    state: View
    box: Optional[Box]
    tone: str = 'heading'
    visible_rows: int = 1
    device: Optional[dict] = None


def epoch(value):
    try:
        return datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp()
    except (AttributeError, OSError, ValueError, OverflowError):
        return None


def plot(samples, key, end_time, width, height, ceiling, tone='heading'):
    """Show the last reading in each time bin. Gutters separate adjacent bars."""
    end = epoch(end_time)
    if end is None:
        return [Line('尚无趋势采样', tone='muted')]
    valid = []
    for sample in objects(samples):
        t, v = epoch(sample.get('observed_at')), num(sample.get(key))
        if t is not None and v is not None and end - 600 <= t <= end:
            valid.append((t, v))
    if not valid:
        return [Line('尚无趋势采样', tone='muted')]
    valid.sort()
    start = max(end - 600, min(valid[0][0], end - 10))
    width, height = max(2, width), max(1, height)
    pitch = 2 if width >= 24 else 1
    bin_count = (width + pitch - 1) // pitch
    bins = [None] * bin_count
    for when, value in valid:
        column = round((when - start) * (bin_count - 1) / (end - start))
        bins[column] = max(0, min(1, value / max(1, ceiling))) * height
    # Leave one quarter of each full cell clear to separate stacked rows.
    blocks = ' ▁▂▃▄▅▆'
    levels = len(blocks) - 1
    gutter = ' ' * (pitch - 1)
    chart = []
    for base in reversed(range(height)):
        chars = []
        for value in bins:
            if value is None:
                chars.append(' ')
            elif base == 0 and value == 0:
                chars.append('·')
            else:
                chars.append(blocks[min(levels, max(0, math.ceil(levels * (value - base))))])
        chart.append(Line(gutter.join(chars).ljust(width), tone=tone))
    elapsed = gap(end - start)
    scale = f'0–{count(ceiling)}' + (' 个' if key in ('running', 'queued') else '%')
    count_text = f'{len(valid)} 点'
    end_clock = datetime.fromtimestamp(end).strftime('%H:%M:%S')
    axis = f'−{elapsed}   {count_text}   {end_clock}'
    captions = [axis + '   ' + scale, axis, f'−{elapsed} {count_text}', count_text]
    chart.append(Line(next((c for c in captions if display_width(c) <= width), clip(count_text, width)),
                      tone='muted'))
    return chart


def reading(label, value, width, tone):
    cells = max(3, min(48, width - display_width(label) - 13))
    return Line(f'{label}  {bar(value, cells)}  {percent(value)}', tone=tone)


def task_items(task):
    return [item for group in objects(task.get('groups')) for item in objects(group.get('items'))]


def task_summary(task):
    stamp = ('本地规划 · 不执行或调度  ' + timestamp(task.get('observed_at')) if task.get('local_plan')
             else '上游检查  ' + observed(task.get('observation')))
    page = Page(title(task), [totals(task_items(task), task), stamp])
    if task.get('description'):
        page.lines.append(Line(show(task['description'])))
    if not objects(task.get('groups')):
        page.lines.append(Line('本次快照尚无已发布分组', tone='muted'))
    return page


def task_picker(snapshot):
    page = Page('选择任务', mode='menu')
    for i, task in enumerate(objects(snapshot.get('tasks'))):
        name = show(task.get('nav_title') or title(task))
        label = ('默认 · ' if i == 0 else '') + name
        page.lines.append(Line(label + '   ' + progress_text(task, total_progress(task_items(task))),
                               ('home', task['id'])))
    return page


def task_selector(snapshot, task):
    page = Page('任务组', mode='menu')
    tasks = objects(snapshot.get('tasks'))
    if not task:
        page.lines.append(Line('当前快照暂无此任务', tone='muted'))
        return page
    if len(tasks) > 1:
        page.info.append(f'任务 {tasks.index(task) + 1}/{len(tasks)} · t 切换')
    page.lines.append(Line(show(task.get('nav_title') or title(task)), tone='heading'))
    all_items = task_items(task)
    page.lines.append(Line('全任务 ' + progress_text(task, total_progress(all_items)), tone='heading'))
    page.lines.append(Line(signal_totals(all_items, task), tone='muted'))
    for group in objects(task.get('groups')):
        items = objects(group.get('items'))
        page.lines.append(Line(f'{title(group)}   {total_progress(items)}', ('group', task['id'], group.get('id'))))
    if not objects(task.get('groups')):
        page.lines.append(Line('暂无已发布分组', ('task_summary', task['id']), 'muted'))
    return page


def peak_gpu(gpus):
    values = [num(gpu.get('percent')) for gpu in gpus]
    return max((v for v in values if v is not None), default=None)


def fleet_selector(snapshot, width=None):
    compact = width is not None and width <= 32
    page = Page('设备', ['CPU/GPU · 集群 R/Q' if compact else '主机 CPU / GPU最高 · 集群 R/Q'], mode='menu')
    for device in objects(snapshot.get('devices')):
        name = title(device)
        if compact and width <= 26 and name.startswith('Studio · '):
            name = name[len('Studio · '):]
        spans = [(name, 'body'), (' ' if compact else '   ', 'body')]
        if is_slurm(device):
            spans.extend([('R ', 'muted'), (count(queue_count(device, 'running_jobs', 'jobs')), 'running'),
                          ('  Q ', 'muted'), (count(queue_count(device, 'queued', 'pending_jobs')), 'pending')])
        elif has_resources(device):
            tele = device.get('telemetry') or {}
            cpu = percent(tele.get('cpu_percent'))
            gpu = percent(peak_gpu(objects(tele.get('gpus'))))
            if compact:
                cpu, gpu = cpu.replace('.0%', '%'), gpu.replace('.0%', '%')
            spans.extend([(cpu, 'cpu'), ('/' if compact else ' / ', 'muted'), (gpu, 'gpu')])
            if tele.get('error') or (tele.get('observation') or {}).get('quality') == 'stale':
                spans.append((' · 旧/缺测', 'muted'))
        else:
            spans.append((show(device.get('kind'), ''), 'body'))
        text = ''.join(value for value, _ in spans)
        page.lines.append(Line(text, ('device', device['id']), spans=tuple(spans)))
    return page


def compact_queue(device, key, state):
    running = key == 'running'
    items_key, count_key = ('jobs', 'running_jobs') if running else ('pending_jobs', 'queued')
    jobs = objects(device.get(items_key))
    total = queue_count(device, count_key, items_key)
    page = Page('运行队列' if running else '排队队列', mode='menu')
    for job in jobs:
        text = queue_job_text(device, job, compact=True)
        searchable = ' '.join([text, show(job.get('id'), ''), show(job.get('state'), ''), show(job.get('location'), '')])
        if state.query.casefold() in searchable.casefold():
            page.lines.append(Line(text, ('queue_job', device['id'], str(job.get('id')))))
    page.info = [
        f'上报 {count(total)}   已列 {len(jobs)}' + (f'   筛选 {state.query}' if state.query else '')
    ]
    if not page.lines:
        missing = '没有匹配作业' if state.query else '无作业' if num(total) == 0 else '暂无逐作业记录'
        page.lines.append(Line(missing, tone='muted'))
    return page


def host_panel(key, device, state, width, height, captured):
    metrics = device.get('telemetry') or {}
    history = metrics.get('history') or []
    inner = max(10, width - 5)
    gpus = objects(metrics.get('gpus'))
    if key == 'cpu':
        values = metrics.get('per_cpu_percent') or []
        cores = metrics.get('logical_cpus') or device.get('logical_cpus') or len(values) or None
        page = Page('处理器 CPU')
        link = ('cores', device['id']) if values else ()
        page.lines = [
            Line(
                f'{show(metrics.get("cpu_model"))}   {count(cores)} 核' + ('  ↵ 各核' if link else ''),
                link,
            ),
            reading('CPU', metrics.get('cpu_percent'), inner, 'cpu'),
        ]
        page.lines.extend(
            plot(history, 'cpu_percent', captured, inner, min(12, max(1, height - 7)), 100, 'cpu')
        )
        loads = metrics.get('load_avg') or [metrics.get('load_1m'), None, None]
        page.lines.append(Line('负载 1/5/15m   ' + ' / '.join(count(v) for v in loads)))
        return page
    if key == 'gpu':
        page = Page('图形 GPU')
        peak = peak_gpu(gpus)
        page.lines = [
            Line(' / '.join(show(g.get('name')) for g in gpus) or '尚无 GPU 设备读数'),
            reading('GPU max' if len(gpus) > 1 else 'GPU', peak, inner, 'gpu'),
        ]
        page.lines.extend(
            plot(history, 'gpu_percent', captured, inner, min(12, max(1, height - 7)), 100, 'gpu')
        )
        for gpu in gpus:
            if len(gpus) > 1:
                page.lines.append(Line(show(gpu.get('name')) + '   ' + percent(gpu.get('percent'))))
            if gpu.get('memory_used_bytes') is not None:
                label = '共享内存' if gpu.get('memory_kind') == 'shared' else '显存'
                suffix = (
                    (' / ' + byte_size(gpu['memory_total_bytes']))
                    if gpu.get('memory_total_bytes')
                    else ''
                )
                page.lines.append(Line(f'{label}   {byte_size(gpu["memory_used_bytes"])}{suffix}'))
        return page
    if key == 'capacity':
        page = Page('内存 · 磁盘')
        for field, label in [('memory', '内存'), ('disk', '磁盘')]:
            data = metrics.get(field) or {}
            used, total = num(data.get('used_bytes')), num(data.get('total_bytes'))
            rate = 100 * used / total if total and used is not None else None
            page.lines.append(reading(label, rate, inner, 'capacity'))
            path = '  ' + show(data.get('path')) if data.get('path') else ''
            page.lines.append(Line(f'  {byte_size(used)} / {byte_size(total)}{path}'))
        if height >= 9:
            rows = min(5, max(1, (height - 7) // 2))
            page.lines.extend(plot(history, 'memory_percent', captured, inner, rows, 100, 'capacity'))
        return page
    if key == 'network':
        net = metrics.get('network_io') or {}
        page = Page('网络 I/O', ['接口  ' + show(net.get('interface'))])
        for label, field in [('↓ 接收', 'rx_bytes_s'), ('↑ 发送', 'tx_bytes_s')]:
            value = num(net.get(field))
            page.lines.append(
                Line(
                    f'{label}    ' + (byte_size(value) + '/s' if value is not None else NA),
                    tone='network',
                )
            )
        return page
    if key == 'process':
        sort_name = {'cpu_percent': 'CPU', 'rss_bytes': 'RSS', 'name': '名称'}[state.sort]
        rows = objects(metrics.get('processes'))
        if state.sort == 'name':
            rows.sort(key=lambda p: show(p.get('name')).casefold())
        else:
            rows.sort(
                key=lambda p: num(p.get(state.sort)) if num(p.get(state.sort)) is not None else -1,
                reverse=True,
            )
        page = Page('进程', [f'PID      CPU%       RSS   名称   · {sort_name} 排序'], mode='menu')
        if state.query:
            page.info.insert(0, '筛选  ' + state.query)
        for process in rows:
            pid, name = str(process.get('pid')), show(process.get('name'))
            if state.query.casefold() in (pid + ' ' + name).casefold():
                page.lines.append(
                    Line(
                        f'{pid:>6} {percent(process.get("cpu_percent")):>7}'
                        f' {byte_size(process.get("rss_bytes")):>10}   {name}',
                        ('process', device['id'], pid, str(process.get('name'))),
                    )
                )
        if not page.lines:
            page.lines.append(Line('没有匹配进程' if state.query else '尚无进程采样', tone='muted'))
        return page
    roles = objects(device.get('roles'))
    page = Page('脚本职责' if roles else '设备作业', mode='menu')
    for role in roles:
        page.lines.append(
            Line(
                role_summary(role, inner),
                ('role', device['id'], role.get('id')),
            )
        )
    if not roles:
        page.info.append('作业观测 · ' + observed(device.get('observation')))
        for group in ('running', 'pending'):
            section = compact_queue(device, group, state)
            page.lines.append(
                Line(
                    section.title + '   ' + section.info[0],
                    tone='heading',
                    section='jobs' if group == 'running' else 'pending_jobs',
                )
            )
            page.lines.extend(section.lines)
    return page


def preview_resources(device, width, height, captured):
    """Compact Home inspector; the device list and device page use full panes."""
    metrics = device.get('telemetry') or {}
    history = metrics.get('history') or []
    lines = [Line('系统资源   ' + observed(metrics.get('observation')), tone='heading')]
    if metrics.get('error'):
        lines.append(Line('采样错误   ' + show(metrics['error']), tone='error'))
    gpus = objects(metrics.get('gpus'))
    meter_width = max(13, min(width, width * 2 // 3 + 4))
    lines.append(reading('CPU', metrics.get('cpu_percent'), meter_width, 'cpu'))
    lines.append(reading('GPU max' if len(gpus) > 1 else 'GPU', peak_gpu(gpus), meter_width, 'gpu'))
    for metric_key, label in [('memory', '内存'), ('disk', '磁盘')]:
        data = metrics.get(metric_key) or {}
        used, total = num(data.get('used_bytes')), num(data.get('total_bytes'))
        ratio = used / total * 100 if total and used is not None else None
        line = reading(label, ratio, meter_width, 'capacity')
        line.text += f'   {byte_size(used)} / {byte_size(total)}'
        if metric_key == 'disk' and data.get('path'):
            line.text += '  ' + show(data['path'])
        lines.append(line)
    state = View(('device', device['id']))
    network = host_panel('network', device, state, width, height, captured)
    lines.append(Line('网络   ' + '   '.join([*network.info, *(line.text for line in network.lines)]),
                      tone='network'))
    cores = metrics.get('per_cpu_percent') or []
    if metrics.get('cpu_model') or cores:
        link = ('cores', device['id']) if cores else ()
        core_count = metrics.get('logical_cpus') or device.get('logical_cpus') or len(cores) or None
        lines.append(Line(f'{show(metrics.get("cpu_model"))}   {count(core_count)} 核'
                          + ('   ↵ 各核' if link else ''), link, 'cpu'))
    for gpu in gpus:
        text = show(gpu.get('name')) + '   ' + percent(gpu.get('percent'))
        if gpu.get('memory_used_bytes') is not None:
            label = '共享内存' if gpu.get('memory_kind') == 'shared' else '显存'
            text += '   ' + label + ' ' + byte_size(gpu['memory_used_bytes'])
            if gpu.get('memory_total_bytes') is not None:
                text += ' / ' + byte_size(gpu['memory_total_bytes'])
        lines.append(Line(text, tone='gpu'))
    loads = metrics.get('load_avg') or [metrics.get('load_1m'), None, None]
    lines.append(Line('负载 1/5/15m   ' + ' / '.join(count(v) for v in loads)))
    rows = max(1, min(5, height // 7))
    for name, metric_key, tone in [('CPU', 'cpu_percent', 'cpu'), ('GPU', 'gpu_percent', 'gpu'),
                              ('内存', 'memory_percent', 'capacity')]:
        lines.append(Line(name + ' 趋势', tone=tone))
        lines.extend(plot(history, metric_key, captured, max(8, width), rows, 100, tone))
    proc = host_panel('process', device, state, width, height, captured)
    lines.append(Line('进程   ' + '  '.join(proc.info), tone='process'))
    lines.extend(proc.lines)
    return lines


def dashboard(snapshot, view, height, width):
    """Lay out independent interactive panes, retaining their cursor on resize."""
    kind = view.path[0]
    selected_task = None
    if kind == 'home':
        tasks = objects(snapshot.get('tasks'))
        selected_task = lookup(tasks, view.path[1]) if len(view.path) > 1 else next(iter(tasks), None)
    device = lookup(snapshot.get('devices'), view.path[1]) if kind == 'device' else None
    fleet = None
    nav_width = min(36, max(22, width // 4), max(20, width - 56))
    if kind == 'devices':
        fleet = fleet_selector(snapshot, width if width < 76 or height < 19 or view.zoom else nav_width)
        cursor = view.panels.setdefault('fleet', View(view.path + ('fleet',)))
        normalize(fleet, cursor)
        if fleet.lines:
            device = lookup(snapshot.get('devices'), fleet.lines[cursor.cursor].target[1])
    if kind == 'home':
        keys = ['groups', 'fleet', 'preview']
        if width >= 96 and height >= 26:
            keys.append('context')
    elif device and is_slurm(device):
        keys = ['scheduler', 'running', 'pending']
    elif device and has_resources(device):
        keys = ['cpu', 'gpu', 'capacity', 'network', 'process']
        if (
            device.get('roles')
            or device.get('kind') == 'Studio'
            or device.get('jobs')
            or device.get('pending_jobs')
        ):
            keys.append('activity')
    elif kind == 'devices':
        keys = ['preview']
    else:
        keys = ['detail']
    if kind == 'devices':
        keys.insert(0, 'fleet')
    embedded = kind == 'devices' and 'preview' not in keys
    if view.focus not in keys:
        view.focus = 'running' if kind == 'device' and 'scheduler' in keys else keys[0]
    compact = len(keys) > 1 and (view.zoom or width < 76 or height < 19)
    body = Box(0, 3 if compact else 2, width, max(3, height - (5 if compact else 4)))
    boxes = {}
    content = body
    if embedded and not compact:
        boxes['fleet'], content = body.columns(nav_width)
    if compact or len(keys) == 1:
        boxes[view.focus] = body
    elif 'preview' in keys:
        nav, boxes['preview'] = body.columns(min(46, max(26, width // 3)))
        if 'context' in keys:
            boxes['preview'], boxes['context'] = boxes['preview'].rows(
                max(13, min(body.h - 7, body.h * 55 // 100))
            )
        if 'groups' in keys:
            boxes['groups'], boxes['fleet'] = nav.rows(max(5, min(nav.h - 5, nav.h // 2)))
        else:
            boxes['fleet'] = nav
    elif 'scheduler' in keys:
        boxes['scheduler'], bottom = content.rows(max(6, min(13, content.h // 3)))
        boxes['running'], boxes['pending'] = bottom.columns(content.w // 2)
    else:
        top, bottom = content.rows(max(7, min(22, content.h * 2 // 5)))
        boxes['cpu'], boxes['gpu'] = top.columns(content.w * 55 // 100)
        left, right = bottom.columns(content.w * 42 // 100)
        boxes['capacity'], boxes['network'] = left.rows(max(5, min(left.h - 3, left.h * 3 // 5)))
        if 'activity' in keys:
            boxes['process'], boxes['activity'] = right.rows(max(4, min(right.h - 3, right.h * 3 // 5)))
        else:
            boxes['process'] = right
    panes = []
    target = ()
    context_target = ()
    if view.focus in ('groups', 'fleet'):
        view.origin = view.focus
    for key in keys:
        box = boxes.get(key)
        w, h = (box.w, box.h) if box else (body.w, body.h)
        identity = (
            target
            if key == 'preview'
            else (context_target or target)
            if key == 'context'
            else view.path + (key,)
        )
        if key == 'detail':
            state = view
        else:
            cache_key = key
            if key == 'groups' and selected_task:
                identity = ('home', selected_task['id'], key)
            if embedded and key != 'fleet':
                cache_key = (device['id'], key)
                identity = ('device', device['id'], key)
            state = view.panels.get(cache_key)
            if state is None or state.path != identity:
                state = view.panels[cache_key] = View(identity)
        if key == 'groups':
            page = task_selector(snapshot, selected_task)
        elif key == 'fleet':
            page = fleet if fleet is not None else fleet_selector(snapshot)
        elif key == 'preview':
            page = (
                make_page(snapshot, state, max(8, w - 5), height=h)
                if target
                else Page('预览', lines=[Line('暂无条目')])
            )
        elif key == 'context':
            if context_target:
                page = make_page(snapshot, state, max(8, w - 5))
            elif target and target[0] == 'device':
                selected = lookup(snapshot.get('devices'), target[1]) or {}
                page = (
                    compact_queue(selected, 'pending', state)
                    if is_slurm(selected)
                    else host_panel('process', selected, state, w, h, snapshot.get('captured_at'))
                )
            else:
                page = Page('关联记录', lines=[Line('此位置暂无关联记录')])
        elif key == 'scheduler':
            page = Page('Slurm · 调度趋势')
            history = objects(device.get('scheduler_history'))
            maximum = max(
                [1]
                + [
                    v
                    for row in history
                    for k in ('running', 'queued')
                    for v in [num(row.get(k))]
                    if v is not None
                ]
            )
            for label, field, counter, jobs_key in [
                ('运行', 'running', 'running_jobs', 'jobs'),
                ('排队', 'queued', 'queued', 'pending_jobs'),
            ]:
                value = count(queue_count(device, counter, jobs_key))
                page.lines.append(Line(f'{label}  {value}', tone=field))
                page.lines.extend(
                    plot(history, field, snapshot.get('captured_at'), max(8, w - 5), 1, maximum, field)
                )
        elif key in ('running', 'pending'):
            page = compact_queue(device, key, state)
        elif key == 'detail':
            page = make_page(snapshot, state, max(8, w - 5))
        else:
            page = host_panel(key, device, state, w, h, snapshot.get('captured_at'))
        page = wrap_page(page, max(12, w - 3))
        normalize(page, state)
        if key in ('groups', 'fleet') and (key == view.origin or (not target and key == 'groups')):
            target = page.lines[state.cursor].target if page.lines else ()
        if key == 'preview' and page.lines:
            context_target = page.lines[state.cursor].target
        prefix = '预览 · ' if key == 'preview' and target else '关联 · ' if key == 'context' else ''
        panel_title = prefix + page.title
        panes.append(
            Pane(
                key,
                panel_title,
                page,
                state,
                box,
                key
                if key
                in ('cpu', 'gpu', 'capacity', 'network', 'running', 'pending', 'process', 'activity')
                else 'heading',
                device=device,
            )
        )
    return panes


def colors():
    palette = dict(
        body=curses.A_NORMAL,
        heading=curses.A_BOLD,
        title=curses.A_BOLD,
        muted=curses.A_NORMAL,
        running=curses.A_BOLD,
        failed=curses.A_BOLD,
    )
    if curses.has_colors():
        try:
            curses.start_color()
            extended = curses.COLORS >= 256
            background = 234 if extended else curses.COLOR_BLACK
            # The monitor's launch profile binds these indexed colors to its
            # charcoal theme. Ordinary terminals get their native 256-color equivalents.
            styles = [
                (('body',), 254, curses.COLOR_WHITE),
                (('muted',), 249, curses.COLOR_WHITE),
                (('heading', 'title'), 116, curses.COLOR_CYAN),
                (('complete', 'completed', 'running', 'cpu', 'process', 'pass_extended', 'pass_later_historical'), 79, curses.COLOR_GREEN),
                (('gpu', 'activity', 'review', 'execution_review', 'reconcile', 'needs_donor'), 141, curses.COLOR_MAGENTA),
                (('network',), 75, curses.COLOR_CYAN),
                (('capacity', 'pending', 'queued', 'partial', 'waiting', 'eligible'), 215, curses.COLOR_YELLOW),
                (('frame',), 66, curses.COLOR_CYAN),
                (('failed', 'error', 'guard', 'physical_guard'), 203, curses.COLOR_RED),
            ]
            for index, (names, color, basic) in enumerate(styles, 1):
                curses.init_pair(index, color if extended else basic, background)
                for name in names:
                    palette[name] = palette.get(name, 0) | curses.color_pair(index)
        except curses.error:
            pass
    return palette


def write(screen, y, x, text, attr, width):
    if width <= 0:
        return
    try:
        screen.addstr(y, x, clip(text, width), attr)
    except curses.error:
        # SIGWINCH or writing the bottom-right cell can invalidate coordinates.
        pass


def pane_frame(screen, palette, pane, focused, hits):
    box, page, state = pane.box, pane.page, pane.state
    if not box or box.h < 3 or box.w < 4:
        return
    x, y, w, h = box.x, box.y, box.w, box.h
    edge = palette.get(pane.tone if focused else 'frame', palette['body']) | (curses.A_BOLD if focused else 0)
    write(screen, y, x, '╭' + '─' * (w - 2) + '╮', edge, w)
    write(screen, y + h - 1, x, '╰' + '─' * (w - 2) + '╯', edge, w)
    for row in range(y + 1, y + h - 1):
        write(screen, row, x, '│', edge, 1)
        write(screen, row, x + w - 1, '│', edge, 1)
    hits.append((box, ('pane', pane.key)))
    label = (' ◆ ' if focused else ' · ') + pane.title + ' '
    write(screen, y, x + 1, label, palette.get(pane.tone, palette['body']) | curses.A_BOLD, w - 3)
    info_room = min(len(page.info), max(0, h - 4))
    info = page.info[-info_room:] if page.mode == 'matrix' and info_room else page.info[:info_room]
    for offset, text in enumerate(info, 1):
        write(screen, y + offset, x + 2, text, palette['muted'], w - 4)
    first_y = y + 1 + len(info)
    available = max(1, y + h - 1 - first_y)
    pane.visible_rows = available
    length = len(page.lines)
    state.scroll = max(0, min(state.scroll, state.cursor, max(0, length - available)))
    state.scroll = max(state.scroll, state.cursor - available + 1)
    if length > available:
        pos = f' {state.cursor + 1}/{length} '
        if display_width(label) + len(pos) + 5 < w:
            write(screen, y, x + w - len(pos) - 2, pos, edge, len(pos))
    for i in range(state.scroll, min(length, state.scroll + available)):
        line = page.lines[i]
        row = first_y + i - state.scroll
        selected = focused and i == state.cursor
        hits.append(
            (Box(x + 1, row, w - 2, 1), ('row', pane.key, i, () if line.pieces else line.target))
        )
        if line.pieces:
            start = x + 2
            for n, (string, tone, cell_selected) in enumerate(line.pieces):
                room = max(0, min(display_width(string), x + w - 1 - start))
                if not room:
                    break
                style = palette.get(tone, palette['body'])
                if focused and cell_selected:
                    style |= curses.A_REVERSE | curses.A_BOLD
                write(screen, row, start, string, style, room)
                if n and n - 1 < len(line.cells):
                    column, target = line.cells[n - 1]
                    hits.append((Box(start, row, room, 1), ('cell', pane.key, i, column, target)))
                start += display_width(string)
        else:
            style = palette.get(line.tone, palette['body'])
            if selected and line.target:
                style |= curses.A_REVERSE
            write(
                screen,
                row,
                x + 1,
                '›' if selected and (line.target or length > available) else ' ',
                edge,
                1,
            )
            if line.spans:
                col = x + 2
                for index, (value, tone) in enumerate(line.spans):
                    room = x + w - 2 - col
                    if room <= 0:
                        break
                    attr = palette.get(tone, palette['body'])
                    if selected and index == 0:
                        attr |= curses.A_REVERSE
                    write(screen, row, col, value, attr, room)
                    col += display_width(value)
            else:
                write(screen, row, x + 2, line.text, style, w - 4)


def button_row(screen, palette, hits, row, start, width, buttons):
    x = start
    for key, label, action in buttons:
        keycap = '[' + key + ']'
        text = keycap + label
        size = display_width(text)
        if x + size > start + width:
            break
        write(screen, row, x, keycap, palette['title'] | curses.A_BOLD, len(keycap))
        write(screen, row, x + len(keycap), label, palette['body'], display_width(label))
        hits.append((Box(x, row, size, 1), action))
        x += size + 2


def paint(screen, palette, snapshot, view, panes, interval, busy, error, note, editing):
    height, width = screen.getmaxyx()
    # Paint every blank cell in the monitor background. On ncurses 5 a
    # persistent background pair also overrides addstr's explicit text color.
    screen.bkgdset(' ', palette['body'])
    screen.erase()
    screen.bkgdset(' ', curses.A_NORMAL)
    hits = []
    if height < 7 or width < 24:
        write(screen, 0, 0, '任务监控 · 请扩大终端', palette['title'], width)
        if height > 1:
            button_row(screen, palette, hits, 1, 0, width, [('q', '退出', ('key', 'q'))])
        screen.refresh()
        return hits
    active = next(p for p in panes if p.key == view.focus)
    kind = view.path[0]
    device = active.device
    caption = (
        '设备列表 · ' + title(device) if kind == 'devices' and device
        else '设备 · ' + title(device) if kind == 'device' and device
        else '总览'
        if kind == 'home'
        else '设备列表'
        if kind == 'devices'
        else active.page.title
    )
    interval_label = '关闭' if not interval else gap(interval)
    controls = [
        ('o', '总览', ('key', 'o')),
        ('d', '设备', ('key', 'd')),
        ('r', '刷新', ('key', 'r')),
        ('i', interval_label, ('key', 'i')),
        ('?', '帮助', ('key', '?')),
    ]
    if width < 70:
        controls = [controls[3], controls[4]]
    if len(objects(snapshot.get('tasks'))) > 1:
        if width < 42:
            controls = [controls[-1]]
        controls.insert(0 if width < 70 else 1, ('t', '任务', ('key', 't')))
    command_width = sum(display_width('[' + k + ']' + v) + 2 for k, v, _ in controls) - 2
    write(
        screen,
        0,
        0,
        '任务监控 / ' + caption,
        palette['title'] | curses.A_BOLD,
        width - command_width - 2,
    )
    button_row(screen, palette, hits, 0, width - command_width, command_width, controls)
    capture = epoch(snapshot.get('captured_at'))
    when = datetime.fromtimestamp(capture).strftime('%H:%M:%S') if capture is not None else NA
    status = '读取中  ' if busy else ''
    status += '采集 ' + when
    if device:
        resource = (
            device.get('observation')
            if is_slurm(device)
            else (device.get('telemetry') or {}).get('observation')
        )
        status += ('   调度 ' if is_slurm(device) else '   资源 ') + observed(resource)
    elif feed_status(snapshot):
        status += '   上游 ' + feed_status(snapshot)
    write(screen, 1, 0, status, palette['muted'], width)
    visible = [p for p in panes if p.box]
    if len(panes) > 1 and len(visible) == 1:
        tabs = []
        names = dict(
            groups='任务',
            fleet='设备',
            preview='预览',
            context='关联',
            cpu='CPU',
            gpu='GPU',
            capacity='容量',
            network='网络',
            process='进程',
            activity='作业/脚本',
            scheduler='调度',
            running='运行',
            pending='排队',
        )
        for pane in panes:
            tabs.append((pane, ('▸' if pane.key == view.focus else ' ') + names[pane.key] + ' '))
        while sum(display_width(label) for _, label in tabs) > width and tabs[0][0].key != view.focus:
            tabs.pop(0)
        x = 0
        for pane, label in tabs:
            size = display_width(label)
            if x + size > width:
                break
            style = (palette['body'] | curses.A_REVERSE | curses.A_BOLD) if pane.key == view.focus else palette['muted']
            write(screen, 2, x, label, style, size)
            hits.append((Box(x, 2, size, 1), ('pane', pane.key)))
            x += size
    for pane in visible:
        pane_frame(screen, palette, pane, pane.key == view.focus, hits)
    report = (
        ('刷新失败 · ' + error + (' · 显示上次快照' if snapshot else ''))
        if error
        else ('采集错误 · ' + show(snapshot['collection_error']))
        if snapshot.get('collection_error')
        else ''
    )
    if not report and device and not is_slurm(device) and (device.get('telemetry') or {}).get('error'):
        report = '硬件采样 · ' + show(device['telemetry']['error'])
    message = (
        report
        if report
        else note
        or active.page.hint
        or (
            '↑↓ 或单击选择 · → 操作面板 · Enter 完整设备'
            if kind == 'devices' and active.key == 'fleet' else
            '↑↓ 选择 · → 操作预览 · Enter 打开'
            if active.key in ('groups', 'fleet')
            else '←→ 选择矩阵列'
            if active.page.mode == 'matrix'
            else '单击或 Enter 打开 · 滚轮滚动'
            if any(l.target for l in active.page.lines)
            else '↑↓ 滚动'
        )
    )
    write(screen, height - 2, 0, message, palette.get('error' if report else 'muted', palette['body']), width)
    if editing:
        label = '间隔 (5s / 10min / 0)' if editing[0] == 'interval' else '筛选 (留空清除)'
        write(screen, height - 1, 0, label + '  ' + editing[1] + '▏', palette['body'] | curses.A_BOLD, width)
    else:
        footer = [('q', '退出', ('key', 'q')), ('b', '返回', ('key', 'b'))]
        if len(panes) > 1:
            footer.extend(
                [('Tab', '切区', ('key', '\t')), ('z', '还原' if view.zoom else '放大', ('key', 'z'))]
            )
        if (
            active.key in ('process', 'running', 'pending')
            or active.key == 'activity'
            and device
            and not device.get('roles')
        ):
            footer.append(('/', '筛选', ('key', '/')))
        if active.key == 'process':
            footer.append(('s', '排序', ('key', 's')))
        if device and (is_slurm(device) or device.get('kind') == 'Studio'):
            footer.extend([('1', '运行', ('key', '1')), ('2', '排队', ('key', '2'))])
        footer.append(('Enter', '打开', ('key', '\n')))
        button_row(screen, palette, hits, height - 1, 0, width, footer)
    screen.refresh()
    return hits


@dataclass(frozen=True)
class Pointer:
    y: int
    x: int
    action: str


def keypress(screen):
    """Decode terminal keys and SGR mouse, including wheel-down on macOS ncurses 5."""
    try:
        key = screen.get_wch()
    except curses.error:
        return None
    if key != '\x1b':
        return key
    screen.timeout(40)
    try:
        second = screen.get_wch()
        if second not in ('[', 'O'):
            curses.unget_wch(second)
            return '\x1b'
        sequence = second
        for _ in range(40):
            part = screen.get_wch()
            if not isinstance(part, str):
                curses.ungetch(part)
                return '\x1b'
            sequence += part
            if '@' <= part <= '~':
                break
        match = re.fullmatch(r'\[<(\d+);(\d+);(\d+)([Mm])', sequence)
        if match:
            button, x, y = (int(v) for v in match.groups()[:3])
            if match[4] == 'm' or button & 32:
                return None
            action = {0: 'click', 64: 'up', 65: 'down'}.get(button & ~28)
            return Pointer(y - 1, x - 1, action) if action else None
        directions = {
            'A': curses.KEY_UP,
            'B': curses.KEY_DOWN,
            'C': curses.KEY_RIGHT,
            'D': curses.KEY_LEFT,
            'H': curses.KEY_HOME,
            'F': curses.KEY_END,
            'Z': curses.KEY_BTAB,
        }
        if sequence[-1] in directions:
            return directions[sequence[-1]]
        return {
            '[1~': curses.KEY_HOME,
            '[4~': curses.KEY_END,
            '[5~': curses.KEY_PPAGE,
            '[6~': curses.KEY_NPAGE,
            '[7~': curses.KEY_HOME,
            '[8~': curses.KEY_END,
        }.get(sequence)
    except curses.error:
        return '\x1b'
    finally:
        screen.timeout(130)


def open_target(stack, target):
    if target[0] == 'home':
        stack[:] = [View(target)]
    else:
        stack.append(View(target))


def event_loop(screen, fetch, interval, device_name):
    palette = colors()
    reader = Refresh(fetch)
    reader.request(False)
    stack = [View()]
    snapshot = {}
    error = note = ''
    editing = None
    previous = None
    dirty = True
    deadline = float('inf')
    panes, hits = [], []
    while True:
        now = time.monotonic()
        view = stack[-1]
        size = screen.getmaxyx()
        anchor = ()
        received = reader.receive()
        if received is not None:
            fresh, error = received
            if fresh is not None:
                previous_pane = next((p for p in panes if p.key == view.focus and p.page.lines), None)
                if previous_pane and previous_pane.state.cursor < len(previous_pane.page.lines):
                    anchor = previous_pane.page.lines[previous_pane.state.cursor].target
                snapshot = fresh
                if device_name:
                    try:
                        device = device_by_name(snapshot, device_name)
                        stack.append(View(('device', device['id'])))
                    except ValueError as exc:
                        stack.append(View(('devices',)))
                        note = str(exc)
                    view, device_name, anchor = stack[-1], None, ()
            deadline = now + interval if interval else float('inf')
            dirty = True
        if not reader.busy and now >= deadline:
            reader.request(True)
            deadline = float('inf')
            dirty = True
        tick = (int(now), size)
        if dirty or tick != previous:
            panes = dashboard(snapshot, view, *size)
            active = next(p for p in panes if p.key == view.focus)
            if anchor:
                previous_cursor = active.state.cursor
                active.state.cursor = next(
                    (i for i, l in enumerate(active.page.lines) if l.target == anchor),
                    active.state.cursor,
                )
                if active.key == 'fleet' and previous_cursor != active.state.cursor:
                    panes = dashboard(snapshot, view, *size)
                    active = next(p for p in panes if p.key == view.focus)
            hits = paint(
                screen, palette, snapshot, view, panes, interval, reader.busy, error, note, editing
            )
            dirty, previous = False, tick
        key = keypress(screen)
        if key is None:
            continue
        dirty = True
        if isinstance(key, Pointer):
            if editing:
                continue
            hit = next((a for box, a in reversed(hits) if box.contains(key.y, key.x)), ())
            if key.action != 'click':
                hover = next((p for p in panes if p.box and p.box.contains(key.y, key.x)), None)
                if hover:
                    view.focus = hover.key
                    move(hover.page, hover.state, -3 if key.action == 'up' else 3)
                continue
            if not hit:
                continue
            if hit[0] == 'key':
                key = hit[1]
            else:
                view.focus = hit[1]
                pane = next(p for p in panes if p.key == view.focus)
                if hit[0] in ('row', 'cell'):
                    pane.state.cursor = hit[2]
                    if hit[0] == 'cell':
                        pane.state.column = hit[3]
                    if hit[-1] and not (view.path[0] == 'devices' and pane.key == 'fleet'):
                        open_target(stack, hit[-1])
                continue
        if editing:
            if key in ('\n', '\r', curses.KEY_ENTER):
                if editing[0] == 'interval':
                    try:
                        interval = parse_interval(editing[1])
                    except ValueError as exc:
                        note = str(exc)
                        continue
                    deadline = time.monotonic() + interval if interval else float('inf')
                    note = '已更新自动读取间隔'
                else:
                    active.state.query = editing[1]
                    active.state.cursor = active.state.scroll = 0
                    note = ''
                editing = None
            elif key == '\x1b':
                editing, note = None, ''
            elif key in ('\b', '\x7f', curses.KEY_BACKSPACE):
                editing[1] = editing[1][:-1]
            elif key == '\x15':
                editing[1] = ''
            elif isinstance(key, str) and key.isprintable() and len(editing[1]) < 80:
                editing[1] += key
            continue
        note = ''
        page, state = active.page, active.state
        if key in ('q', 'Q', '\x03'):
            return
        if key in ('\x1b', 'b', curses.KEY_BACKSPACE, '\x7f', '\b'):
            if view.zoom:
                view.zoom = False
            elif view.path[0] == 'devices' and active.key != 'fleet':
                view.focus = 'fleet'
            elif len(stack) > 1:
                stack.pop()
        elif key == '?':
            if view.path[0] == 'help':
                stack.pop()
            else:
                stack.append(View(('help',)))
        elif key == 'o':
            stack[:] = [View(stack[0].path)]
        elif key == 't' and snapshot.get('tasks'):
            if view.path[0] == 'tasks':
                stack.pop()
            else:
                tasks = objects(snapshot.get('tasks'))
                context = view.path if view.path[0] in ('group','cell','target','job','task_summary') else stack[0].path
                chosen = context[1] if len(context) > 1 else tasks[0]['id']
                index = next((i for i, task in enumerate(tasks) if task.get('id') == chosen), 0)
                stack.append(View(('tasks',), cursor=index))
        elif key == 'd' and view.path[0] != 'devices':
            stack.append(View(('devices',)))
        elif key == 'r':
            reader.request(True)
        elif key == 'i':
            editing = ['interval', '']
        elif key in ('\t', curses.KEY_BTAB) and len(panes) > 1:
            index = panes.index(active) + (1 if key == '\t' else -1)
            view.focus = panes[index % len(panes)].key
        elif key == 'z' and len(panes) > 1:
            view.zoom = not view.zoom
        elif key == '/' and (
            active.key in ('process', 'running', 'pending')
            or active.key == 'activity'
            and page.title == '设备作业'
        ):
            editing = ['filter', state.query]
        elif key == 's' and active.key == 'process':
            fields = ['cpu_percent', 'rss_bytes', 'name']
            state.sort = fields[(fields.index(state.sort) + 1) % len(fields)]
            state.cursor = state.scroll = 0
        elif key in ('1', '2') and view.path[0] in ('device', 'devices'):
            desired = 'running' if key == '1' else 'pending'
            if any(p.key == desired for p in panes):
                view.focus = desired
            else:
                activity = next((p for p in panes if p.key == 'activity'), None)
                if activity:
                    view.focus = activity.key
                    index = queue_position(activity.page, 'jobs' if key == '1' else 'pending_jobs')
                    if index is not None:
                        activity.state.cursor = index
        elif key in (curses.KEY_DOWN, 'j', curses.KEY_UP, 'k'):
            move(page, state, 1 if key in (curses.KEY_DOWN, 'j') else -1)
        elif key in (curses.KEY_NPAGE, curses.KEY_PPAGE):
            move(page, state, active.visible_rows if key == curses.KEY_NPAGE else -active.visible_rows)
        elif key in (curses.KEY_HOME, 'g', curses.KEY_END, 'G'):
            move(page, state, len(page.lines) if key in (curses.KEY_END, 'G') else -len(page.lines))
        elif active.key in ('groups', 'fleet') and key in (curses.KEY_RIGHT, 'l') and page.lines:
            keys = {pane.key for pane in panes}
            view.focus = 'cpu' if 'cpu' in keys else 'running' if 'running' in keys else 'preview'
        elif view.path[0] == 'devices' and active.key != 'fleet' and key in (curses.KEY_LEFT, 'h'):
            view.focus = 'fleet'
            view.zoom = False
        elif (
            active.key == 'preview'
            and key in (curses.KEY_LEFT, 'h')
            and (page.mode != 'matrix' or state.column == 0)
        ):
            view.focus = view.origin or 'groups'
        elif page.mode == 'matrix' and key in (curses.KEY_LEFT, 'h', curses.KEY_RIGHT, 'l'):
            state.column = max(
                0, min(page.columns - 1, state.column + (1 if key in (curses.KEY_RIGHT, 'l') else -1))
            )
        elif key in ('n', '\t', curses.KEY_BTAB):
            if page.mode == 'matrix' and page.columns:
                state.column = (state.column + 1) % page.columns
                if state.column == 0:
                    state.cursor = (state.cursor + 1) % max(1, len(page.lines))
            else:
                move(page, state, 1, actions_only=True)
        elif key in ('\n', '\r', curses.KEY_ENTER) and page.lines:
            target = page.lines[state.cursor].target
            if target:
                open_target(stack, target)


def interactive(screen, fetch, interval, device_name):
    try:
        curses.curs_set(0)
    except curses.error:
        pass
    screen.keypad(False)
    screen.timeout(130)
    sys.stdout.write('\x1b[?1000h\x1b[?1006h')
    sys.stdout.flush()
    try:
        return event_loop(screen, fetch, interval, device_name)
    finally:
        sys.stdout.write('\x1b[?1006l\x1b[?1000l')
        sys.stdout.flush()


def open_screen(fetch, interval, device_name):
    term = os.environ.get('TERM', '')
    version = getattr(curses, 'ncurses_version', None)
    legacy_xterm = (sys.platform == 'darwin' and version is not None and version.major < 6
                    and term.startswith(('xterm', 'ghostty', 'screen', 'tmux')))
    if legacy_xterm:
        curses.setupterm(term=term, fd=sys.stdout.fileno())
    if not legacy_xterm or not curses.tigetstr('rep'):
        return curses.wrapper(interactive, fetch, interval, device_name)

    # Darwin's ncurses 5 truncates a repeated Unicode glyph to a single byte
    # when using terminfo REP. The system xterm-256color description lacks REP.
    fallback = {'TERM': 'xterm-256color', 'TERMINFO': '/usr/share/terminfo',
                'TERMINFO_DIRS': '/usr/share/terminfo'}
    original = {key: os.environ.get(key) for key in fallback}

    def restore():
        for key, value in original.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value

    def start(screen):
        restore()  # Worker threads and child probes inherit the user's environment.
        return interactive(screen, fetch, interval, device_name)

    try:
        os.environ.update(fallback)
        return curses.wrapper(start)
    finally:
        restore()


def run(fetch, interval_seconds=20, once=False, initial_device=None):
    """Run the dashboard. fetch(False) reads the current snapshot; r calls fetch(True)."""
    if (
        once
        or not (sys.stdin.isatty() and sys.stdout.isatty())
        or os.environ.get('TERM', 'dumb') == 'dumb'
    ):
        print(plain(check_snapshot(fetch(False)), initial_device))
        return 0
    interval = (
        parse_interval(interval_seconds) if isinstance(interval_seconds, str) else interval_seconds
    )
    if num(interval) is None or not 0 <= interval <= 86400:
        raise ValueError('自动读取间隔应在 0 至 86400 秒之间')
    try:
        open_screen(fetch, interval, initial_device)
    except KeyboardInterrupt:
        return 130
    return 0
