import { parseUploadPathSegment } from "./createUploadFilePath";
import type { fileDeletionStores } from "./fileDeletionStores";

type Store = ReturnType<typeof fileDeletionStores>[number];
type Scope = {
  workspaceId: string;
  typebotId: string;
  deleteBot: boolean;
  resultIds: Set<string>;
  exportVersions: Set<string | null>;
  publicOnly?: boolean;
};

export const deleteArchivedFiles = async (store: Store, scope: Scope) => {
  const { workspaceId, typebotId, resultIds, deleteBot, exportVersions } =
    scope;
  for (const id of [workspaceId, typebotId, ...resultIds, ...exportVersions])
    if (id !== null && parseUploadPathSegment(id) !== id)
      throw new Error("Invalid file deletion scope");

  const root = `workspaces/${workspaceId}/typebots/${typebotId}/`;
  for (const visibility of scope.publicOnly
    ? ["public"]
    : ["public", "private", "public/tmp"]) {
    const prefix = `${visibility}/${root}`;
    // A linked bot can have uploads belonging to another bot's result.
    // Even when deleting the bot, never infer result ownership from this prefix.
    if (deleteBot || resultIds.size > 10) {
      await removeMatching(store, prefix, (suffix) => {
        if (!suffix.startsWith("results/")) return deleteBot;
        const [, id, file] = suffix.split("/");
        return Boolean(file) && resultIds.has(id);
      });
    } else {
      for (const id of resultIds)
        await removeMatching(store, `${prefix}results/${id}/`);
    }
  }

  if (scope.publicOnly) return;
  if (deleteBot)
    await removeMatching(store, `public/tmp/typebots/${typebotId}/`);
  await removeMatching(store, `private/tmp/${root}results-exports/`, (name) => {
    if (deleteBot) return true;
    if (name.startsWith("typebot-")) return exportVersions.has(null);
    const [version] = name.split("--");
    return exportVersions.has(version);
  });
};

const removeMatching = async (
  { client, bucket }: Store,
  prefix: string,
  matches: (suffix: string) => boolean = () => true,
) => {
  // minio 7.1.3's removeObjects can swallow per-key and transport errors.
  // Delete individually with bounded concurrency, then check the listing.
  for (const verify of [false, true]) {
    const batch: string[] = [];
    for await (const { name } of client.listObjectsV2(bucket, prefix, true)) {
      if (!name?.startsWith(prefix)) throw new Error("Unexpected object key");
      if (!matches(name.slice(prefix.length))) continue;
      if (verify) throw new Error("Files still pending deletion");
      if (name.split("/").some((part: string) => part === "." || part === ".."))
        throw new Error("Invalid object key");
      batch.push(name);
      if (batch.length === 16)
        await removeBatch(client, bucket, batch.splice(0));
    }
    await removeBatch(client, bucket, batch);
  }
};

const removeBatch = async (
  client: Store["client"],
  bucket: string,
  keys: string[],
) => {
  const results = await Promise.allSettled(
    keys.map((key) => client.removeObject(bucket, key)),
  );
  if (results.some((r) => r.status === "rejected"))
    throw new Error("Failed to remove files");
};
