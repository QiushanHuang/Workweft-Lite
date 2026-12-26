"""Generate the entirely synthetic, repeatable render-farm example."""
from datetime import datetime, timedelta, timezone
import json
import math
import sys

BASE = datetime(2026, 6, 14, 8, 30, tzinfo=timezone.utc)


def when(minutes=0):
    return (BASE - timedelta(minutes=minutes)).isoformat().replace("+00:00", "Z")


def host(key, name, cpu, gpu, phase):
    history = []
    for i in reversed(range(21)):
        history.append(dict(observed_at=when(i/2),
                            cpu_percent=round(cpu + 9*math.sin(i*.42+phase)*math.sin(i*.6), 1),
                            gpu_percent=round(gpu + 8*math.cos(i*.5+phase)*math.sin(i*.8), 1)))
    return dict(id=key, title=name, kind="Studio", connection="reported", route="合成采样",
                telemetry=dict(cpu_model="16-core worker", logical_cpus=16, cpu_percent=cpu,
                               per_cpu_percent=[cpu + i % 8 - 3.5 for i in range(16)], load_avg=[8.6, 8.3, 7.1],
                               memory=dict(used_bytes=22*2**30, total_bytes=64*2**30),
                               disk=dict(used_bytes=440*2**30, total_bytes=1024*2**30),
                               network_io=dict(interface="demo0", rx_bytes_s=4023000, tx_bytes_s=678900),
                               gpus=[dict(name="GPU 0", percent=gpu, memory_used_bytes=12*2**30,
                                          memory_total_bytes=24*2**30)],
                               history=history,
                               processes=[dict(name="renderer", pid=810+i, cpu_percent=cpu*4-i*3,
                                               rss_bytes=3*2**30) for i in range(3)]))


def demo():
    pool = dict(id="pool", title="Queue · A", kind="Slurm", connection="reported", route="渲染队列")
    east = host("east", "Studio · East", 66, 89, 1)
    east["telemetry"]["storage_volumes"] = [
        dict(id="system", title="系统盘", path="/", kind="system", total_bytes=1024*2**30,
             used_bytes=440*2**30, free_bytes=584*2**30),
        dict(id="archive", title="影像资料盘", path="/media/aurora", kind="external",
             total_bytes=4096*2**30, used_bytes=3072*2**30, free_bytes=1024*2**30),
    ]
    west = host("west", "Studio · West", 48, 72, 3)
    local = dict(id="preview", title="Preview", kind="Host", connection="local", route="预览",
                 telemetry=dict(cpu_model="Preview worker", logical_cpus=8, cpu_percent=24,
                                memory=dict(used_bytes=6*2**30, total_bytes=16*2**30)))
    tasks = []
    sequence = 0
    for m, name in enumerate(["镜头渲染", "材质对照", "色彩校验", "构图预演"]):
        groups = []
        for n, scene in enumerate(["晨雾", "林间", "暮色", "夜航"][:4 if m == 0 else 1]):
            group = dict(id=f"scene-{n}", title=scene, row_label="镜头", column_label="光位", kind="matrix",
                         rows=["A","B","C","D","E"], columns=["01","02","03","04","05","06"], items=[])
            for i, row in enumerate(group["rows"]):
                for j, col in enumerate(group["columns"]):
                    k = (i*13+j*7+n*3+m*6) % 19
                    done = 12 if m == 3 or k < 10-m else 0 if k >= 17 else 19-k
                    run = int(done < 12 and k in (12, 14, 16))
                    queued = int(done < 12 and k == 15)
                    batch = row + col
                    item = dict(id=f"s{n}-{batch}", title=f"{name} · {scene} {batch}", row=row, column=col,
                                done=done, target=12, running=run, queued=queued)
                    if run or queued:
                        sequence += 1
                        node = pool if queued else [east, west, pool][sequence % 3]
                        job = dict(id=f"job-{sequence:03}", device=node["id"], batch=batch, submitted_at=when(25),
                                   status="queued" if queued else "running", phase="渲染",
                                   location="Priority" if queued else node["title"])
                        if run:
                            job.update(started_at=when(12), elapsed="00:12:00", pid=5000+sequence,
                                       last_step=40+sequence%40, target_step=100)
                        item["jobs"] = [job]
                        key = "running_jobs" if run else "queued"
                        node[key] = node.get(key, 0)+1
                    group["items"].append(item)
            groups.append(group)
        count = sum(item["done"] for group in groups for item in group["items"])
        history = [dict(at=when(i*15), done=round(count*(1-i/16)**1.3)) for i in reversed(range(1, 16))]
        tasks.append(dict(id=["render", "materials", "colour", "layout"][m], title=name, groups=groups,
                          archived=m == 3, unit_label="帧", history=history))
    pool["scheduler_history"] = [dict(observed_at=when(i/2), running=pool["running_jobs"]-i%5,
                                      queued=pool["queued"]+i%4) for i in reversed(range(21))]
    report = dict(id="review", title="四组镜头的光照对照", summary="从构图预演到逐帧复核",
                  body="""## 观察目标
比较同一机位在六种光照方向下的轮廓与层次。四组场景共享相同的镜头编号，每格包含十二帧。所有数字和观察记录均为合成示例。

## 读图
先打开「镜头渲染」，找到晨雾的 A01，再对照暮色的同一格。格内的绿色区域表示已完成帧数，蓝色区域表示正在生成的帧数。

## 复核顺序
优先检查高光处是否丢失纹理，然后比较阴影边缘的过渡。渲染任务完成只代表帧文件就绪，画面质量仍需单独审核。

## 下一步
在所有机位都有可读图像后，按光位汇总复核记录。缺失的帧保留为空，避免将它们统计为质量不合格。""")
    agents = [dict(id="director", title="场景统筹", role="协调", status="active", summary="核对四组镜头的输出和候选机位。",
                   task_ids=["render", "layout"]),
              dict(id="light", title="灯光助理", role="渲染", status="active", summary="逐组生成六个光位的帧序列。",
                   parent_id="director", task_ids=["render", "materials"]),
              dict(id="grade", title="色彩复核", role="检查", status="waiting", summary="等待镜头齐备后复核暗部层次。",
                   parent_id="director", task_ids=["colour"])]
    return dict(schema_version=1, captured_at=when(),
                project=dict(id="aurora", title="Aurora · 极光短片", category="影像制作 · 四组场景",
                             description="以镜头和光位为坐标，跟踪渲染、材质和调色。所有任务、读数与对话均为合成示例。"),
                tasks=tasks, devices=[pool, east, west, local], agents=agents,
                reports=[report, dict(id="palette", title="调色记录", summary="亮部与暗部的复核清单",
                                      body="## 高光\n比较光源方向对高光形状的影响。\n\n## 暗部\n保留阴影中的细节，逐帧核对闪烁。")],
                questions=[dict(id="framing", title="四组镜头是否使用相同的机位？", status="done",
                                answer="预演清单已经统一机位编号。", report_id="review"),
                           dict(id="light", title="六个光位是否都已覆盖？", status="partial",
                                answer="部分镜头仍在渲染。", report_id="review", dependencies=["framing"]),
                           dict(id="shadows", title="暗部层次是否保留？", status="open", report_id="palette",
                                dependencies=["light"])],
                conversations=[
                    dict(id="demo-scene", title="晨雾与暮色的对照", agent_id="light",
                         goal=dict(text="按同一机位和光位复核镜头", status="active"),
                         turns=[dict(id="t1", request="先从哪个镜头开始？", reply="先看 **A01**。固定机位，再逐个改变光位。",
                                     at=when(18), status="done"),
                                dict(id="t2", request="哪些帧还需要复核？", reply="在任务矩阵中查看蓝色区段。\n\n- 已完成的帧可以开始复核。\n- 排队中的帧继续等待。",
                                     at=when(3), status="active")]),
                    dict(id="demo-review", title="暗部质量复核", agent_id="grade", updated_at=when(22),
                         turns=[dict(id="t1", request="能确认所有暗部层次了吗？", reply="还不能。需要等待其余机位的完整序列。",
                                     at=when(22), status="waiting")])])


def development():
    """A fictional product team's design and migration checklist."""
    def task(key, title, items, archived=False):
        return dict(id=key, title=title, archived=archived, unit_label="项",
                    groups=[dict(id="checks", title="验收清单", items=[
                        dict(id=f"check-{i}", title=name, done=done, target=total)
                        for i, (name, done, total) in enumerate(items)])])
    return dict(schema_version=1, captured_at=when(30),
                project=dict(id="workweft-lite", title="Workweft Lite 开发", category="产品设计 · 合成示例",
                             description="用虚构的界面改进与功能迁移清单演示跨项目查看。这里的数字不代表产品发布进度。"),
                tasks=[task("ui", "UI 优化", [("窄屏导航", 4, 4), ("键盘焦点", 3, 5), ("长标题换行", 2, 3)]),
                       task("migration", "功能迁移", [("旧快照导入", 3, 3), ("分屏布局恢复", 1, 4), ("历史记录", 0, 3)]),
                       task("sketch", "交互草图", [("初版审阅", 2, 2)], True)],
                reports=[dict(id="review", title="界面与迁移验收清单", summary="合成的设计评审记录",
                              body="## 界面复核\n在窄屏查看长标题和任务切换，再检查键盘焦点能否回到原位置。"
                                   "\n## 迁移复核\n使用两份样例快照，逐一对照历史任务、分屏和阅读视图。以上为合成示例。")],
                questions=[dict(id="focus", title="键盘切换后焦点是否可见？", status="partial",
                                answer="示例清单仍有两项待复核。", report_id="review")],
                agents=[dict(id="designer", title="界面设计", status="active", task_ids=["ui"])],
                conversations=[dict(id="demo-interface", title="窄屏任务导航", agent_id="designer",
                                    turns=[dict(id="t1", request="怎样核对长标题？", at=when(35), status="done",
                                                reply="先用窄屏打开任务，再用键盘切换到下一项。")])])


if __name__ == "__main__":
    json.dump(development() if sys.argv[1:] == ["--development"] else demo(), sys.stdout, ensure_ascii=False, indent=2)
    print()
