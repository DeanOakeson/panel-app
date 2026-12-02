import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

/**
 * Finding and removing every stored file under a Supabase Storage folder
 * (PANEL-106). Deleting an assignment or a course uses these, so no
 * submitted file or course material is left behind with no record pointing
 * at it.
 */

/** The bucket that holds submitted files and course material files. */
export const SUBMISSION_BUCKET = "assignment-submissions";

/** Supabase lists at most this many entries per call. */
const LIST_PAGE = 1000;

/** Supabase removes at most this many paths per call. */
const REMOVE_BATCH = 1000;

type Storage = ReturnType<typeof getSupabaseAdmin>;

/** Finds every file inside a folder and its subfolders. */
export async function listStorageFiles(
  storage: Storage,
  folderPath: string,
  bucket = SUBMISSION_BUCKET
): Promise<string[]> {
  const filePaths: string[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await storage.storage
      .from(bucket)
      .list(folderPath, { limit: LIST_PAGE, offset });

    if (error) throw error;

    for (const entry of data ?? []) {
      const entryPath = `${folderPath}/${entry.name}`;

      // A folder has no id; a file has one
      if (entry.id) {
        filePaths.push(entryPath);
      } else {
        filePaths.push(...(await listStorageFiles(storage, entryPath, bucket)));
      }
    }

    if (!data || data.length < LIST_PAGE) break;

    offset += LIST_PAGE;
  }

  return filePaths;
}

/**
 * Removes every file inside a folder and its subfolders, and returns how
 * many it removed. Throws on a storage error, so a caller can stop before
 * deleting the records that point at the files.
 */
export async function removeStorageFolder(
  storage: Storage,
  folderPath: string,
  bucket = SUBMISSION_BUCKET
): Promise<number> {
  const filePaths = await listStorageFiles(storage, folderPath, bucket);

  for (let i = 0; i < filePaths.length; i += REMOVE_BATCH) {
    const { error } = await storage.storage
      .from(bucket)
      .remove(filePaths.slice(i, i + REMOVE_BATCH));

    if (error) throw error;
  }

  return filePaths.length;
}
