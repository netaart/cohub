---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": patch
---

`prepareImage` from `@neta-art/cohub/media` turns a browser image a model may reject, such as a BMP, or one larger than a chat needs, into an upright WebP (JPEG where WebP encoding is missing) of at most 1984 px; SVG and images the browser cannot decode come back as `unsupported` for upload as files, and `isPreparableImageFile` checks a file before reading it. `cohub spaces prompt --image` accepts BMP, TIFF and AVIF and uploads each image in the type it was converted to. `@neta-art/cohub/media` 新增 `prepareImage`：在浏览器中把模型可能拒收的图片（如 BMP）或超出聊天所需尺寸的图片转为方向正确、最长边不超过 1984 px 的 WebP（不支持 WebP 编码时用 JPEG）；SVG 和浏览器无法解码的图片返回 `unsupported`，交给调用方按普通文件上传；`isPreparableImageFile` 可在读取前判断文件。`cohub spaces prompt --image` 支持 BMP、TIFF 和 AVIF，并按转换后的实际类型上传。
