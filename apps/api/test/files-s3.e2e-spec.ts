import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

// s3rver không có type đi kèm
// eslint-disable-next-line @typescript-eslint/no-require-imports
const S3rver = require('s3rver') as new (opts: Record<string, unknown>) => { run(): Promise<AddressInfo>; close(): Promise<void> };

/**
 * Lưu file qua chuẩn S3 (driver dùng cho MinIO / SeaweedFS / Cloudflare R2 trên VPS).
 * Mặc định chạy với s3rver giả lập ngay trong test. Muốn thử với máy chủ S3 thật: đặt S3_TEST_ENDPOINT.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('Lưu file trên S3', () => {
  let app: INestApplication;
  let fake: { close(): Promise<void> } | null = null;
  let dir = '';
  let endpoint = process.env.S3_TEST_ENDPOINT ?? '';
  const accessKeyId = process.env.S3_TEST_ACCESS_KEY ?? 'S3RVER';
  const secretAccessKey = process.env.S3_TEST_SECRET_KEY ?? 'S3RVER';
  const bucket = 'cardiy-test';

  beforeAll(async () => {
    if (!endpoint) {
      dir = mkdtempSync(path.join(tmpdir(), 'cardiy-s3-'));
      const server = new S3rver({ port: 0, address: '127.0.0.1', silent: true, directory: dir });
      const addr = await server.run();
      fake = server;
      endpoint = `http://127.0.0.1:${addr.port}`;
    }
    const s3 = new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
    try {
      await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    } catch (e) {
      if (!/BucketAlready/.test((e as Error).name)) throw e;
    }
    app = await createApp({ FILE_STORAGE: 's3', S3_ENDPOINT: endpoint, S3_BUCKET: bucket, S3_ACCESS_KEY: accessKeyId, S3_SECRET_KEY: secretAccessKey, S3_FORCE_PATH_STYLE: true });
  });

  afterAll(async () => {
    await app?.close();
    await fake?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('tải ảnh lên S3; trình duyệt tải lại qua API bằng link có chữ ký (không gọi thẳng kho S3/R2)', async () => {
    const { token } = await login(app, PHONES.owner);
    const http = app.getHttpServer();
    const up = await request(http).post('/api/files').set(bearer(token)).attach('file', PNG, 's3.png').expect(201);
    expect(up.body.url).not.toContain(endpoint);
    const u = new URL(up.body.url);
    expect(u.pathname).toBe(`/api/files/raw/${up.body.id}`);
    const res = await request(http)
      .get(u.pathname + u.search)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect(Buffer.compare(res.body as Buffer, PNG)).toBe(0);
    // Sửa chữ ký / hết hạn → từ chối
    await request(http)
      .get(`${u.pathname}?exp=${u.searchParams.get('exp')}&sig=sai`)
      .expect(403);
    await request(http)
      .get(`${u.pathname}?exp=1&sig=${u.searchParams.get('sig')}`)
      .expect(403);
  });

  it('kho lưu trữ cấu hình sai (bucket không có): báo lỗi rõ ràng (502), không phải "Internal server error"', async () => {
    const bad = await createApp({ FILE_STORAGE: 's3', S3_ENDPOINT: endpoint, S3_BUCKET: 'khong-co-bucket-nay', S3_ACCESS_KEY: accessKeyId, S3_SECRET_KEY: secretAccessKey, S3_FORCE_PATH_STYLE: true });
    try {
      const { token } = await login(bad, PHONES.owner);
      const r = await request(bad.getHttpServer()).post('/api/files').set(bearer(token)).attach('file', PNG, 'loi.png').expect(502);
      expect(r.body.message).toContain('Không lưu được ảnh lên kho lưu trữ');
      expect(r.body.message).toContain('bucket');
    } finally {
      await bad.close();
    }
  });
});
