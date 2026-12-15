import json
from pathlib import Path
import subprocess
import sys
import tempfile

import bpy

sys.path.insert(0, str(Path(__file__).parent))
from render import render


scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.render.resolution_x = 160
scene.render.resolution_y = 120
scene.render.resolution_percentage = 100
scene.render.fps = 24
scene.render.fps_base = 1.0
with tempfile.TemporaryDirectory() as work:
    dest = Path(work)
    render(scene, {'first': 1, 'samples': 1}, dest)
    image = bpy.data.images.load(str(dest / 'frame.png'))
    assert tuple(image.size) == (160, 120)
    render(scene, {'first': 4, 'last': 6, 'samples': 1}, dest)
    metadata = subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=codec_name,width,height,nb_frames,r_frame_rate', '-of', 'json', str(dest / 'movie.mp4'),
    ])
    stream, = json.loads(metadata)['streams']
    assert stream['codec_name'] == 'h264'
    assert stream['nb_frames'] == '3' and stream['r_frame_rate'] == '24/1'
    assert (stream['width'], stream['height']) == (160, 120)
    print('Blender PNG and MP4 verified')
