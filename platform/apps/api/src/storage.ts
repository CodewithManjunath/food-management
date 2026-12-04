import { randomUUID } from "node:crypto";
import { S3Client, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "./config.js";

const client = new S3Client({
  region: config.S3_REGION,
  ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT, forcePathStyle: true } : {}),
  ...(config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY
    ? { credentials: { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY } }
    : {}),
});

export async function signUpload(
  userId: string,
  scope: "photos" | "verification",
  mimeType: string,
  sha256: string,
  sizeBytes: number,
) {
  if (!config.S3_ACCESS_KEY_ID || !config.S3_SECRET_ACCESS_KEY) {
    throw Object.assign(new Error("Secure file storage is not configured"), { status: 503 });
  }
  const extensions: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "application/pdf": "pdf",
  };
  const extension = extensions[mimeType];
  if (!extension) throw Object.assign(new Error("Unsupported file type"), { status: 400 });
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > 5 * 1024 * 1024) {
    throw Object.assign(new Error("Files must be 5 MB or smaller"), { status: 400 });
  }
  const checksum = Buffer.from(sha256, "hex").toString("base64");
  const key = `${userId}/${scope}/${randomUUID()}.${extension}`;
  const command = new PutObjectCommand({
    Bucket: config.S3_BUCKET,
    Key: key,
    ContentType: mimeType,
    ContentLength: sizeBytes,
    ChecksumSHA256: checksum,
    ServerSideEncryption: "AES256",
  });
  return {
    key,
    url: await getSignedUrl(client, command, { expiresIn: 300 }),
    headers: {
      "content-type": mimeType,
      "x-amz-checksum-sha256": checksum,
      "x-amz-server-side-encryption": "AES256",
    },
  };
}

export function signDownload(key: string) {
  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key, ResponseContentDisposition: "inline" }),
    { expiresIn: 300 },
  );
}

export async function inspectObject(key: string) {
  const result = await client.send(new HeadObjectCommand({
    Bucket: config.S3_BUCKET,
    Key: key,
    ChecksumMode: "ENABLED",
  }));
  const checksum = result.ChecksumSHA256
    ? Buffer.from(result.ChecksumSHA256, "base64").toString("hex")
    : "";
  return {
    sizeBytes: result.ContentLength || 0,
    mimeType: result.ContentType || "",
    sha256: checksum,
  };
}
