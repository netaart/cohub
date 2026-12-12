#!/usr/bin/env node
const [major, minor] = process.versions.node.split(".").map(Number);
if (!(major >= 24 || (major === 22 && minor >= 21))) {
  process.stderr.write(`cohub requires Node.js ^22.21.0 || >=24 (current: ${process.version})\n`);
  process.exit(1);
}

const { enableCompileCache } = await import("node:module");
enableCompileCache();
await import("../dist/bootstrap.js");
