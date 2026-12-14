---
"@neta-art/cohub": minor
---

Generation task views now include 3D models: `GenerationOutputType` gains `"3d"`. Each model appears once, in its best viewable format (GLB, then glTF, then STL), with the provider thumbnail as `previewUrl`. Its other formats, texture maps and thumbnails are no longer separate outputs.
