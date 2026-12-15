import json
from pathlib import Path
import subprocess
import sys

import bpy


def configure_gpu(scene):
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'OPTIX'
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == 'OPTIX'
    if not any(device.use for device in prefs.devices):
        raise RuntimeError('No OptiX device available')
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'GPU'


def render(scene, spec, dest):
    settings = scene.render
    if scene.camera is None or (settings.use_sequencer and scene.sequence_editor and scene.sequence_editor.strips):
        raise ValueError('Expected a camera scene without Freestyle or video editing')
    if any(s.render.use_freestyle for s in bpy.data.scenes) or bpy.app.autoexec_fail:
        raise ValueError('Bake script dependencies before rendering')
    if any(node.type == 'OUTPUT_FILE' for group in bpy.data.node_groups for node in group.nodes):
        raise ValueError('Compositor file outputs are not supported')
    for path in bpy.utils.blend_paths(absolute=True, packed=False):
        if not Path(path).is_file():
            raise ValueError('Missing project dependency')
    if 'samples' in spec:
        scene.cycles.samples = spec['samples']
    if max(settings.resolution_x, settings.resolution_y) * settings.resolution_percentage > 819200:
        raise ValueError('Resolution exceeds 8192 pixels')
    settings.image_settings.file_format = 'PNG'
    settings.image_settings.color_mode = 'RGBA'
    settings.image_settings.color_depth = '8'
    settings.use_multiview = False
    settings.use_file_extension = True
    settings.filepath = str(dest / 'frame.png')
    first = spec['first']
    last = spec.get('last', first)
    encoder = None
    if last > first:
        fps = settings.fps / settings.fps_base
        encoder = subprocess.Popen([
            'ffmpeg', '-nostdin', '-v', 'error', '-framerate', str(fps), '-f', 'image2pipe', '-c:v', 'png', '-i', '-',
            '-an', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264',
            '-movflags', '+faststart', str(dest / 'movie.mp4'),
        ], stdin=subprocess.PIPE)
    try:
        for number in range(first, last + 1):
            scene.frame_set(number)
            if bpy.ops.render.render(write_still=True) != {'FINISHED'}:
                raise RuntimeError('Frame failed')
            if encoder:
                encoder.stdin.write((dest / 'frame.png').read_bytes())
            print('COHUB_FRAME', number - first + 1, flush=True)
    finally:
        if encoder:
            encoder.stdin.close()
            if encoder.wait() != 0:
                raise RuntimeError('Video encoding failed')


if __name__ == '__main__':
    spec = json.loads(sys.argv[sys.argv.index('--') + 1])
    scene = bpy.context.scene
    configure_gpu(scene)
    render(scene, spec, Path('/out'))
