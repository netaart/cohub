import base64
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

import requests


def download(inputs, root):
    for item in inputs:
        dest = (root / item['path']).resolve()
        if not dest.is_relative_to(root):
            raise ValueError('Invalid asset path')
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open('xb') as target:
            for part in item['parts']:
                with requests.get(part['url'], timeout=90, stream=True, allow_redirects=False) as response:
                    response.raise_for_status()
                    digest = hashlib.sha256()
                    size = 0
                    for chunk in response.iter_content(1024 * 1024):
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
    args = ['bwrap', '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
            '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'HOME', '/scratch', '--setenv', 'TMPDIR', '/scratch',
            '--tmpfs', '/scratch', '--dev', '/dev', '--proc', '/proc', '--cap-drop', 'ALL']
    for path in ['/usr', '/lib', '/lib64', '/bin', '/opt/blender', '/etc/ld.so.cache', '/etc/fonts']:
        if Path(path).exists():
            args.extend(['--ro-bind', path, path])
    for device in ['/dev/nvidia0', '/dev/nvidiactl', '/dev/nvidia-uvm', '/dev/nvidia-uvm-tools']:
        if Path(device).exists():
            args.extend(['--dev-bind', device, device])
    return args + ['--ro-bind', str(project), '/project', '--bind', str(out), '/out',
                   '--ro-bind', '/opt/render/render.py', '/render.py', '--chdir', '/project',
                   '/opt/blender/blender', '-b', '--factory-startup', '--disable-autoexec',
                   '/project/' + spec['scene'], '--python-exit-code', '1', '--python', '/render.py', '--', json.dumps(spec)]


def execute(job, root):
    spec = job['spec']
    project, out = root / 'project', root / 'out'
    project.mkdir()
    out.mkdir()
    total = spec.get('last', spec['first']) - spec['first'] + 1
    required = sum(p['bytes'] for item in job['inputs'] for p in item['parts'])
    if required + 5 * 1024**3 > shutil.disk_usage(root).free:
        raise RuntimeError('Insufficient scratch space')
    download(job['inputs'], project)
    upload(job['progress'], json.dumps({'phase': 'rendering', 'done': 0}))
    done = 0
    last_update = 0
    with subprocess.Popen(command(project, out, spec), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        for line in process.stdout:
            if line.startswith(b'COHUB_FRAME '):
                done = int(line.split()[1])
                if time.monotonic() - last_update >= 4 or done == total:
                    phase = 'encoding' if total > 1 and done == total else 'rendering'
                    upload(job['progress'], json.dumps({'phase': phase, 'done': done}))
                    last_update = time.monotonic()
        if process.wait() or done != total:
            raise RuntimeError('Blender failed')
    path = out / ('frame.png' if total == 1 else 'movie.mp4')
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 2 * 1024**3:
        raise ValueError('Invalid output')
    with path.open('rb') as file:
        digest = hashlib.file_digest(file, 'sha256').hexdigest()
        file.seek(0)
        upload(job['output'], file)
    upload(job['progress'], json.dumps({'phase': 'uploaded', 'done': done, 'digest': digest, 'bytes': path.stat().st_size}))


def main(ticket):
    url = base64.urlsafe_b64decode(ticket + '=' * (-len(ticket) % 4)).decode()
    response = requests.get(url, timeout=60, allow_redirects=False)
    response.raise_for_status()
    job = response.json()
    upload(job['progress'], json.dumps({'phase': 'downloading', 'done': 0}))
    try:
        with tempfile.TemporaryDirectory(dir='/root/autodl-tmp') as work:
            execute(job, Path(work))
    except Exception:
        upload(job['progress'], json.dumps({'phase': 'failed', 'done': 0}))
        raise


if __name__ == '__main__':
    # 禁止在容器日志中输出带有签名地址的异常详情。
    sys.excepthook = lambda kind, value, trace: print(kind.__name__, file=sys.stderr)
    main(sys.argv[1])
