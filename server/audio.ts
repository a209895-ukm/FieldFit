import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

/**
 * Voice recordings.
 * - Cloud Storage bucket when BUCKET is set — used on Cloud Run. The bucket's lifecycle rule
 *   deletes recordings after 180 days.
 * - Local files next to the SQLite database otherwise — used for local development and tests.
 */
const bucketName = process.env.BUCKET;
const objectName = (id: string) => `recordings/${id}.audio`;

let bucketPromise: Promise<any> | null = null;
const bucket = () =>
  (bucketPromise ??= import("@google-cloud/storage").then(({ Storage }) =>
    new Storage().bucket(bucketName!),
  ));

const audioDir = resolve(
  dirname(resolve(process.env.FIELDFIT_DATABASE ?? ".data/fieldfit.sqlite")),
  "audio",
);
const audioFile = (id: string) => resolve(audioDir, id + ".audio");

export async function saveAudio(id: string, bytes: Uint8Array, type: string) {
  if (bucketName) {
    await (await bucket())
      .file(objectName(id))
      .save(Buffer.from(bytes), { contentType: type, resumable: false });
    return;
  }
  await mkdir(audioDir, { recursive: true });
  await writeFile(audioFile(id), bytes);
}

/** Returns null when no recording is stored. */
export async function loadAudio(id: string): Promise<Uint8Array | null> {
  try {
    if (bucketName) {
      const [data] = await (await bucket()).file(objectName(id)).download();
      return new Uint8Array(data);
    }
    return new Uint8Array(await readFile(audioFile(id)));
  } catch (error: any) {
    if (error?.code === 404 || error?.code === "ENOENT") return null;
    throw error;
  }
}

export async function deleteAudio(id: string) {
  if (bucketName) {
    await (await bucket())
      .file(objectName(id))
      .delete({ ignoreNotFound: true });
    return;
  }
  await rm(audioFile(id), { force: true });
}
