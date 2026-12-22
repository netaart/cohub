import { error } from "./output.js";

export async function readSecret(label: string, options: { echo?: boolean; trim?: boolean } = {}): Promise<string> {
  const { echo = false, trim = true } = options;
  const finish = (value: string) => (trim ? value.trim() : value);
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of stdin) chunks.push(Buffer.from(chunk));
    return finish(Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, ""));
  }
  process.stderr.write(`  ${label}: `);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve) => {
    let value = "";
    const onData = (chunk: Buffer) => {
      const chars = [...chunk.toString("utf8")];
      for (const [index, char] of chars.entries()) {
        if (char === "\u0003") process.exit(130);
        if (char === "\r" || char === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stderr.write("\n");
          if (chars.slice(index + 1).join("").trim()) error("Multi-line values cannot be pasted at the prompt", "Pipe the value on stdin or pass it as a file");
          return resolve(finish(value));
        }
        const erased = char === "\u007f";
        if (echo && (!erased || value)) process.stderr.write(erased ? "\b \b" : char);
        value = erased ? value.slice(0, -1) : value + char;
      }
    };
    stdin.on("data", onData);
  });
}
