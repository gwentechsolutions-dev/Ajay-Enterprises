// Separate, opt-in cleanup of individually approved private objects. Never enumerate a bucket.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const digest = (data) => createHash("sha256").update(data).digest("hex");
function check(value, message) {
  if (!value) throw Error(message);
}
async function fetchObject(bucket, path) {
  const { data, error } = await bucket.download(path);
  check(!error && data, "Could not read " + path);
  return Buffer.from(await data.arrayBuffer());
}
export async function backupFiles(bucket, dir, review) {
  const dest = join(dir, "objects");
  mkdirSync(dest, { mode: 0o700 });
  const objects = [];
  for (const path of review.reviewFiles) {
    const bytes = await fetchObject(bucket, path);
    const hash = digest(bytes);
    const file = join(dest, digest(path));
    writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
    check(digest(readFileSync(file)) === hash, "File backup verification failed");
    objects.push({ path, hash });
  }
  const manifest = JSON.stringify(
    { target: review.target, token: review.token, bucket: review.bucket, objects },
    null,
    2,
  );
  writeFileSync(join(dir, "objects.json"), manifest, { flag: "wx", mode: 0o600 });
  return digest(manifest);
}

export function verifyFiles(dir, review) {
  const manifest = readFileSync(join(dir, "objects.json"));
  check(digest(manifest) === review.fileDigest, "File manifest changed");
  const { objects, target, token, bucket } = JSON.parse(manifest);
  check(
    target === review.target &&
      token === review.token &&
      bucket === review.bucket &&
      JSON.stringify(objects.map((o) => o.path)) === JSON.stringify(review.reviewFiles),
    "File archive differs from database snapshot",
  );
  for (const { path, hash } of objects)
    check(
      digest(readFileSync(join(dir, "objects", digest(path)))) === hash,
      "Invalid object backup: " + path,
    );
}

export async function purgeFiles(bucket, dir, approved, manifestHash, review) {
  const manifest = readFileSync(join(dir, "objects.json"));
  check(digest(manifest) === manifestHash, "File manifest changed");
  const { target, token, bucket: name, objects } = JSON.parse(manifest);
  check(
    target === review.target && token === review.token && name === review.bucket,
    "Wrong target, bucket or database archive",
  );
  check(
    Array.isArray(approved) && approved.length && new Set(approved).size === approved.length,
    "Expected distinct approved object paths",
  );
  for (const path of approved) {
    const obj = objects.find((entry) => entry.path === path);
    check(
      obj && review.reviewFiles.includes(path) && !review.liveFiles.has(path),
      "Unapproved or still referenced file: " + path,
    );
    check(digest(readFileSync(join(dir, "objects", digest(path)))) === obj.hash, "Backup changed: " + path);
    check(digest(await fetchObject(bucket, path)) === obj.hash, "Stored object changed: " + path);
  }
  for (const path of approved) {
    const { error, data } = await bucket.remove([path]);
    check(!error && data?.length === 1, "Verify partial cleanup before retrying: " + path);
    console.log("Removed approved object", path);
  }
}
