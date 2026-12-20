import "server-only";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

// التخزين داخل خوادم الشركة (SeaweedFS بواجهة S3)، والملفات لا تُعرض بروابط عامة أبدًا
const client = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: "us-east-1",
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY ?? "",
    secretAccessKey: process.env.S3_SECRET_KEY ?? "",
  },
});

const bucket = () => process.env.S3_BUCKET ?? "resumes";

export async function putObject(key: string, body: Uint8Array, contentType: string) {
  await client.send(
    new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }),
  );
}

export async function getObjectStream(key: string) {
  const res = await client.send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  return res.Body?.transformToWebStream() ?? null;
}

export async function deleteObjects(keys: string[]) {
  if (keys.length === 0) return;
  await client.send(
    new DeleteObjectsCommand({
      Bucket: bucket(),
      Delete: { Objects: keys.map((Key) => ({ Key })) },
    }),
  );
}
