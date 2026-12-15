import asyncio
from functools import cache
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import time
from uuid import UUID

import dramatiq
from dramatiq.brokers.redis import RedisBroker
from dramatiq.middleware.time_limit import TimeLimitExceeded
import pynvml as nvml
from redis import Redis
import requests


namespace = os.environ.get('BLENDER_NAMESPACE', 'dramatiq')
queue = os.environ.get('BLENDER_QUEUE', 'cohub_blender')
scratch = Path(os.environ['BLENDER_SCRATCH']).resolve(strict=True)
min_free_mib = int(os.environ.get('BLENDER_MIN_FREE_MIB', '8192'))
max_load = int(os.environ.get('BLENDER_MAX_GPU_LOAD', '20'))
if min_free_mib <= 0 or not 0 <= max_load <= 100:
    raise ValueError('Expected positive free MiB and GPU load between 0 and 100')


@cache
def gpu():
    nvml.nvmlInit()
    return nvml.nvmlDeviceGetHandleByIndex(int(os.environ.get('BLENDER_GPU_INDEX', '0')))


def has_capacity(free_bytes, load):
    return free_bytes >= min_free_mib * 1024**2 and load <= max_load


class RenderBroker(RedisBroker):
    def consume(self, queue_name, prefetch=1, timeout=5000):
        return super().consume(queue_name, prefetch=1, timeout=timeout)

    def do_fetch(self, queue_name, count):
        # 在 Redis 领取消息之前检查显卡，忙碌时让其他节点领取任务。
        if queue_name == queue:
            device = gpu()
            free = nvml.nvmlDeviceGetMemoryInfo(device).free
            load = nvml.nvmlDeviceGetUtilizationRates(device).gpu
            if not has_capacity(free, load):
                return []
        return self._dispatch('fetch')(queue_name, count)


client = Redis.from_url(os.environ['BLENDER_REDIS_URL'], socket_connect_timeout=5, socket_timeout=10)
broker = RenderBroker(client=client, namespace=namespace)
dramatiq.set_broker(broker)


class Cancelled(Exception):
    pass


class Attempt:
    def __init__(self, task_id, attempt_id):
        self.key = f'{namespace}:render:{UUID(task_id)}:{UUID(attempt_id)}'

    def claim(self):
        raw = client.getdel(f'{self.key}:manifest')
        if raw is None:
            return None
        return json.loads(raw)

    def check(self):
        if not client.exists(f'{self.key}:progress'):
            raise Cancelled()

    def report(self, phase, done=0, **extra):
        value = json.dumps({'phase': phase, 'done': done, **extra})
        if not client.set(f'{self.key}:progress', value, xx=True, keepttl=True):
            raise Cancelled()


def download(inputs, root, attempt):
    checked = time.monotonic()
    for item in inputs:
        dest = (root / item['path']).resolve()
        if not dest.is_relative_to(root):
            raise ValueError('Invalid asset path')
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open('xb') as target:
            for part in item['parts']:
                with requests.get(part['url'], timeout=90, stream=True, allow_redirects=False) as response:
                    if response.status_code != 200:
                        raise RuntimeError('Asset download failed')
                    digest = hashlib.sha256()
                    size = 0
                    for chunk in response.iter_content(1024 * 1024):
                        if time.monotonic() - checked >= 2:
                            attempt.check()
                            checked = time.monotonic()
                        size += len(chunk)
                        if size > part['bytes']:
                            raise ValueError('Oversized input')
                        digest.update(chunk)
                        target.write(chunk)
                    if size != part['bytes'] or digest.hexdigest() != part['digest']:
                        raise ValueError('Input checksum mismatch')


def upload(ticket, data):
    result = requests.put(ticket['uploadUrl'], headers=ticket.get('headers', {}), data=data, timeout=180, allow_redirects=False)
    if result.status_code not in (200, 201, 204):
        raise RuntimeError('Upload failed')


def command(project, out, spec):
    device = gpu()
    args = ['bwrap', '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
            '--setenv', 'CUDA_VISIBLE_DEVICES', nvml.nvmlDeviceGetUUID(device),
            '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'HOME', '/scratch', '--setenv', 'TMPDIR', '/scratch',
            '--tmpfs', '/scratch', '--dev', '/dev', '--proc', '/proc', '--cap-drop', 'ALL']
    for path in ['/usr', '/lib', '/lib64', '/bin', '/opt/blender', '/etc/ld.so.cache', '/etc/fonts']:
        if Path(path).exists():
            args.extend(['--ro-bind', path, path])
    card = f'/dev/nvidia{nvml.nvmlDeviceGetMinorNumber(device)}'
    args.extend(['--dev-bind', card, card])
    for path in ['/dev/nvidiactl', '/dev/nvidia-uvm', '/dev/nvidia-uvm-tools']:
        if Path(path).exists():
            args.extend(['--dev-bind', path, path])
    return args + ['--ro-bind', str(project), '/project', '--bind', str(out), '/out',
                   '--ro-bind', str(Path(__file__).resolve().with_name('render.py')), '/render.py', '--chdir', '/project',
                   '/opt/blender/blender', '-b', '--factory-startup', '--disable-autoexec',
                   '/project/' + spec['scene'], '--python-exit-code', '1', '--python', '/render.py', '--', json.dumps(spec)]


async def run_blender(attempt, args, total):
    attempt.report('rendering')
    process = await asyncio.create_subprocess_exec(
        *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        env={'PATH': '/usr/bin:/bin'},
    )
    done = 0
    checked = updated = time.monotonic()
    try:
        while True:
            if time.monotonic() - checked >= 2:
                attempt.check()
                checked = time.monotonic()
            try:
                line = await asyncio.wait_for(process.stdout.readline(), 2)
            except TimeoutError:
                continue
            if not line:
                break
            if line.startswith(b'COHUB_FRAME '):
                done = int(line.split()[1])
                if time.monotonic() - updated >= 4 or done == total:
                    phase = 'encoding' if total > 1 and done == total else 'rendering'
                    attempt.report(phase, done)
                    updated = time.monotonic()
        if await process.wait() or done != total:
            raise RuntimeError('Blender failed')
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()


def execute(job, root, attempt):
    spec = job['spec']
    project, out = root / 'project', root / 'out'
    project.mkdir()
    out.mkdir()
    total = spec.get('last', spec['first']) - spec['first'] + 1
    required = sum(p['bytes'] for item in job['inputs'] for p in item['parts'])
    if required + 5 * 1024**3 > shutil.disk_usage(root).free:
        raise RuntimeError('Insufficient scratch space')
    download(job['inputs'], project, attempt)
    asyncio.run(run_blender(attempt, command(project, out, spec), total))
    path = out / ('frame.png' if total == 1 else 'movie.mp4')
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 2 * 1024**3:
        raise ValueError('Invalid output')
    with path.open('rb') as file:
        digest = hashlib.file_digest(file, 'sha256').hexdigest()
        file.seek(0)
        attempt.check()
        upload(job['output'], file)
    attempt.report('uploaded', total, digest=digest, bytes=path.stat().st_size)


@dramatiq.actor(queue_name=queue, max_retries=0, time_limit=45 * 60 * 1000)
def render_blender(*, task_id, params):
    attempt = Attempt(task_id, params['attempt_id'])
    job = attempt.claim()
    if job is None:
        return
    try:
        attempt.report('downloading')
        with tempfile.TemporaryDirectory(dir=scratch) as work:
            execute(job, Path(work), attempt)
    except Cancelled:
        return
    except (Exception, TimeLimitExceeded) as error:
        # 请求异常可能包含签名地址，只记录异常类型。
        client.set(f'{attempt.key}:progress', json.dumps({'phase': 'failed', 'done': 0}), xx=True, keepttl=True)
        raise RuntimeError(f'Render failed: {type(error).__name__}') from None
