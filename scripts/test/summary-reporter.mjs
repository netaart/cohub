import { resolve } from "node:path";

const PREFIX = "COHUB_TEST_SUMMARY ";
const FILE_PREFIX = "COHUB_TEST_FILE ";

export default async function* summaryReporter(source) {
  for await (const event of source) {
    if (event.type === "test:summary" && !event.data.file) {
      yield `${PREFIX}${JSON.stringify(event.data.counts)}\n`;
    } else if (
      event.type === "test:complete" &&
      event.data.nesting === 0 &&
      event.data.file &&
      resolve(event.data.name) === event.data.file
    ) {
      // With process isolation each file reports as one top-level test whose
      // duration covers its whole subprocess, imports included.
      const seconds = event.data.details.duration_ms / 1000;
      yield `${FILE_PREFIX}${JSON.stringify({ file: event.data.file, seconds })}\n`;
    }
  }
}
