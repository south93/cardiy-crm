import { validateEnv } from '../config/env';
import { sniffMime } from './files.service';
import { LinkSigner, normalizeS3Endpoint, S3Storage } from './storage';

const BASE_ENV = {
  DATABASE_URL: 'postgresql://cardiy:cardiy@localhost:5432/cardiy',
  JWT_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
};

describe('Cloudflare R2 / S3 storage & nhận diện ảnh WebP', () => {
  it('chuẩn hoá Cloudflare R2 endpoint kể cả khi dư dấu / hoặc dính tên bucket ở cuối', () => {
    expect(normalizeS3Endpoint('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/', 'cardiy')).toBe('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');

    expect(normalizeS3Endpoint('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/cardiy/', 'cardiy')).toBe('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');
  });

  it('validateEnv: cho phép S3_* rỗng khi FILE_STORAGE=local, bắt buộc đủ khoá khi FILE_STORAGE=s3', () => {
    const localEnv = validateEnv({
      ...BASE_ENV,
      FILE_STORAGE: 'local',
      S3_ENDPOINT: '',
      S3_ACCESS_KEY: '',
      S3_SECRET_KEY: '',
      S3_PUBLIC_URL: '',
    });
    expect(localEnv.FILE_STORAGE).toBe('local');
    expect(localEnv.S3_ENDPOINT).toBeUndefined();

    expect(() =>
      validateEnv({
        ...BASE_ENV,
        FILE_STORAGE: 's3',
        S3_ENDPOINT: 'https://example.r2.cloudflarestorage.com',
        S3_BUCKET: 'cardiy',
      }),
    ).toThrow(/S3_ACCESS_KEY/);

    const r2Env = validateEnv({
      ...BASE_ENV,
      FILE_STORAGE: 's3',
      S3_ENDPOINT: 'https://example.r2.cloudflarestorage.com',
      S3_REGION: 'auto',
      S3_BUCKET: 'cardiy',
      S3_ACCESS_KEY: 'key-demo',
      S3_SECRET_KEY: 'secret-demo',
    });
    expect(r2Env.FILE_STORAGE).toBe('s3');
    expect(r2Env.S3_REGION).toBe('auto');
  });

  it('S3Storage: link CDN chỉ cho ảnh công khai, còn lại đi qua API với link có hạn; và nhận diện đúng chữ ký RIFF..WEBP', async () => {
    const signer = new LinkSigner('bi-mat', 'https://crm.cardiy.vn/');
    // 12 byte đầu chuẩn RIFF....WEBP
    const fakeWebp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(16)]);
    expect(sniffMime(fakeWebp)).toBe('image/webp');

    const privateR2 = new S3Storage('cardiy', {
      endpoint: 'https://example.r2.cloudflarestorage.com',
      region: 'auto',
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      forcePathStyle: true,
    }, signer);
    // Ảnh đơn hàng: trình duyệt tải qua API (không gọi thẳng R2), link có chữ ký + hạn dùng
    const signed = await privateR2.signedUrl('tenant-1/2026/11/anh.webp', 'f1', 3600);
    expect(signed).toMatch(/^https:\/\/crm\.cardiy\.vn\/api\/files\/raw\/f1\?exp=\d+&sig=[\w-]+$/);
    const u = new URL(signed);
    expect(signer.verify('f1', Number(u.searchParams.get('exp')), u.searchParams.get('sig')!)).toBe(true);
    expect(signer.verify('f2', Number(u.searchParams.get('exp')), u.searchParams.get('sig')!)).toBe(false);
    expect(signer.verify('f1', Math.floor(Date.now() / 1000) - 1, signer.sign('f1', Math.floor(Date.now() / 1000) - 1))).toBe(false);

    const cdnR2 = new S3Storage('cardiy', {
      endpoint: 'https://example.r2.cloudflarestorage.com',
      region: 'auto',
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      forcePathStyle: true,
      publicUrl: 'https://img.cardiy.vn/',
    }, signer);
    // Ảnh công khai (gian hàng, tin đăng…) mới dùng link CDN vĩnh viễn
    expect(await cdnR2.signedUrl('tenant-1/2026/11/anh.webp', 'f1', 3600, { public: true })).toBe('https://img.cardiy.vn/tenant-1/2026/11/anh.webp');
    // Mặc định riêng tư (CCCD, GPLX, giấy tờ…): vẫn là link có hạn qua API dù đã cấu hình CDN
    const privateLink = await cdnR2.signedUrl('tenant-1/2026/11/cccd.webp', 'f2', 3600);
    expect(privateLink).not.toContain('img.cardiy.vn');
    expect(privateLink).toContain('/api/files/raw/f2?exp=');
  });
});
