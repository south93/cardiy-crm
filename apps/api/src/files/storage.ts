import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

/**
 * Link tải qua API có chữ ký + hạn dùng (`/api/files/raw/:id?exp=&sig=`): trình duyệt không cần gọi thẳng kho lưu trữ
 * (không phụ thuộc link presigned của R2/S3, CORS, giờ máy chủ hay mạng chặn tên miền R2).
 */
export class LinkSigner {
  constructor(
    private readonly secret: string,
    private readonly publicApiUrl: string,
  ) {}

  sign(fileId: string, exp: number): string {
    return createHmac('sha256', this.secret).update(`${fileId}.${exp}`).digest('base64url');
  }

  verify(fileId: string, exp: number, sig: string): boolean {
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
    const expected = Buffer.from(this.sign(fileId, exp));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  url(fileId: string, ttlSeconds: number): string {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return `${this.publicApiUrl.replace(/\/+$/, '')}/api/files/raw/${fileId}?exp=${exp}&sig=${this.sign(fileId, exp)}`;
  }
}

/** Nơi lưu file thật. Đổi giữa thư mục cục bộ và S3/MinIO/R2 bằng biến FILE_STORAGE, không phải sửa code. */
export interface StorageDriver {
  readonly signer: LinkSigner;
  put(key: string, body: Buffer, mime: string): Promise<void>;
  read(key: string): Promise<Buffer>;
  /**
   * Link tải có hạn dùng, dùng thẳng trong thẻ <img>.
   * `public`: ảnh vốn hiển thị công khai (gian hàng, tin đăng, bài cộng đồng…) được phép dùng link CDN vĩnh viễn.
   * Mặc định là riêng tư: luôn là link có hạn qua API (giấy tờ cá nhân, ảnh đơn hàng…).
   */
  signedUrl(key: string, fileId: string, ttlSeconds: number, opts?: { public?: boolean }): Promise<string>;
}

export class LocalStorage implements StorageDriver {
  constructor(
    private readonly root: string,
    readonly signer: LinkSigner,
  ) {}

  private full(key: string): string {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Đường dẫn file không hợp lệ');
    return p;
  }

  async put(key: string, body: Buffer): Promise<void> {
    const p = this.full(key);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, body);
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.full(key));
  }

  async signedUrl(_key: string, fileId: string, ttlSeconds: number): Promise<string> {
    return this.signer.url(fileId, ttlSeconds);
  }
}

/** Chuẩn hoá endpoint Cloudflare R2 nếu người dùng dán nhầm cả tên bucket vào cuối URL */
export function normalizeS3Endpoint(endpoint: string | undefined, bucket: string): string | undefined {
  if (!endpoint) return undefined;
  const trimmed = endpoint.trim().replace(/\/+$/, '');
  const r2WithBucket = trimmed.match(/^(https?:\/\/[a-z0-9]+\.(?:eu\.|fedramp\.)?r2\.cloudflarestorage\.com)\/([^/]+)$/i);
  if (r2WithBucket && r2WithBucket[2] === bucket) return r2WithBucket[1];
  return trimmed;
}

export class S3Storage implements StorageDriver {
  private readonly client: S3Client;
  private readonly publicUrl?: string;
  readonly normalizedEndpoint?: string;

  constructor(
    private readonly bucket: string,
    opts: {
      endpoint?: string;
      region: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      forcePathStyle: boolean;
      publicUrl?: string;
    },
    readonly signer: LinkSigner,
  ) {
    const endpoint = normalizeS3Endpoint(opts.endpoint, bucket);
    this.normalizedEndpoint = endpoint;
    this.publicUrl = opts.publicUrl?.trim().replace(/\/+$/, '') || undefined;
    const isR2 = !!endpoint && /\.r2\.cloudflarestorage\.com$/i.test(endpoint);
    this.client = new S3Client({
      endpoint,
      region: isR2 && (!opts.region || opts.region === 'us-east-1') ? 'auto' : opts.region || 'auto',
      forcePathStyle: opts.forcePathStyle,
      // Bắt buộc với AWS SDK v3 >= 3.729 khi kết nối Cloudflare R2 / S3-compatible để tránh lỗi chữ ký CRC32
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: opts.accessKeyId && opts.secretAccessKey ? { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey } : undefined,
    });
  }

  async put(key: string, body: Buffer, mime: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: mime,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  }

  async read(key: string): Promise<Buffer> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!res.Body) throw new Error('File rỗng');
    return Buffer.from(await res.Body.transformToByteArray());
  }

  async signedUrl(key: string, fileId: string, ttlSeconds: number, opts?: { public?: boolean }): Promise<string> {
    // Ảnh công khai có CDN thì dùng link CDN vĩnh viễn; còn lại (ảnh đơn hàng, CCCD, giấy tờ…) đi qua API với link có hạn
    if (this.publicUrl && opts?.public) return `${this.publicUrl}/${key}`;
    return this.signer.url(fileId, ttlSeconds);
  }
}
