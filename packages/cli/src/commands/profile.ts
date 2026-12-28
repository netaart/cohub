import type { Command } from "commander";
import { uploadAvatarAsset } from "../avatar.js";
import { createClient } from "../client.js";
import { json as outJson, jsonRequested, ok, error, handleHttp } from "../output.js";

type ProfileUpdateOptions = {
  username?: string;
  displayName?: string;
  json?: boolean;
};

export function registerProfile(program: Command): void {
  const profileCmd = program.command("profile").description("Manage your profile");

  const metadata = profileCmd.command("metadata").description("Manage namespaced account metadata");
  metadata.command("get <namespace>")
    .description("Read your public and private fields as JSON")
    .option("--json", "Output as JSON")
    .action(async (namespace: string) => {
      try {
        outJson(await createClient().user.getMetadata(namespace));
      } catch (e) {
        handleHttp(e);
      }
    });

  metadata.command("set <namespace>")
    .description("Patch fields, using null to delete a field")
    .option("--public <json>", "Public fields as a JSON object")
    .option("--private <json>", "Personal fields as a JSON object")
    .option("--json", "Output the updated namespace as JSON")
    .action(async (namespace: string, opts: { public?: string; private?: string; json?: boolean }) => {
      if (opts.public === undefined && opts.private === undefined) return error("Pass --public or --private.");
      const parse = (text?: string) => {
        if (text === undefined) return undefined;
        let value: unknown;
        try {
          value = JSON.parse(text);
        } catch {
          return error("Invalid JSON.");
        }
        if (!value || typeof value !== "object" || Array.isArray(value)) return error("Expected a JSON object.");
        return value as Record<string, unknown>;
      };
      try {
        const result = await createClient().user.updateMetadata({ namespace, public: parse(opts.public), private: parse(opts.private) });
        if (jsonRequested(opts)) return outJson(result);
        ok("Metadata updated");
      } catch (e) {
        handleHttp(e);
      }
    });

  profileCmd
    .command("get <username>")
    .description("Show a public user profile")
    .option("--metadata <namespace>", "Include public fields from this namespace")
    .option("--json", "Output as JSON")
    .action(async (username: string, opts: { metadata?: string; json?: boolean }) => {
      const client = createClient();
      try {
        const result = await client.users.getByUsername(username, { metadata: opts.metadata });
        if (jsonRequested(opts)) return outJson(result);
        const handle = result.profile.username ? `@${result.profile.username}` : result.profile.userUuid;
        console.log(`\n  ${result.profile.displayName} (${handle})`);
        console.log(`  Spaces: ${result.spaces.length}`);
        console.log(`  Apps:   ${result.apps.length}\n`);
        if (result.profile.publicMetadata) console.log(JSON.stringify(result.profile.publicMetadata, null, 2));
        if (result.spaces.length > 0) {
          console.log("  Spaces:");
          for (const space of result.spaces) {
            console.log(`    - ${space.name} [${space.accessLabel}] ${space.spaceUrl}`);
          }
          console.log("");
        }
        if (result.apps.length > 0) {
          console.log("  Apps:");
          for (const app of result.apps) {
            console.log(`    - ${app.title} ${app.publicUrl}`);
          }
          console.log("");
        }
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  profileCmd
    .command("update")
    .description("Update your profile")
    .option("--username <username>", "Public username")
    .option("--display-name <name>", "Display name")
    .option("--json", "Output as JSON")
    .action(async (opts: ProfileUpdateOptions) => {
      const input = {
        username: opts.username,
        displayName: opts.displayName,
      };
      if (input.username === undefined && input.displayName === undefined) {
        return error("Nothing to update", "Pass --username or --display-name.");
      }

      const client = createClient();
      try {
        const result = await client.user.updateProfile(input);
        if (jsonRequested(opts)) return outJson(result);
        ok("Profile updated");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  profileCmd
    .command("avatar <path>")
    .description("Upload your avatar")
    .option("--json", "Output as JSON")
    .action(async (path: string, opts: { json?: boolean }) => {
      const client = createClient();
      try {
        const asset = await uploadAvatarAsset({ client, purpose: "user_avatar", path });
        const result = await client.user.updateProfile({ avatarUrl: asset.publicUrl });
        if (jsonRequested(opts)) return outJson({ ...result, asset });
        ok("Avatar updated");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
