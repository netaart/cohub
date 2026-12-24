import { syncListeners, syncSpaceListeners } from "../apps/api/src/channel-listeners.js";

async function main() {
  const spaceId = process.argv[2];
  console.log(spaceId ? `Syncing gateway listeners for space ${spaceId}...` : "Syncing all gateway listeners...");
  console.log(await (spaceId ? syncSpaceListeners(spaceId) : syncListeners()));
}

main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
