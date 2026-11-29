import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { CurrentAuth, RequirePermissions } from '../../common/auth.decorators';
import { clientIp, type RequestAuth } from '../../common/request-auth';
import { LegacyImportService } from './legacy-import.service';

/** Nhập toàn bộ file AppSheet (.xlsx): xem trước → nhập chạy nền → hỏi tiến độ */
@Controller('imports/appsheet-full')
export class LegacyImportController {
  constructor(private readonly svc: LegacyImportService) {}

  @RequirePermissions('data.import')
  @Get('latest')
  latest(@CurrentAuth() auth: RequestAuth) {
    return this.svc.latest(auth.access);
  }

  @RequirePermissions('data.import')
  @Post('preview')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 60 * 1024 * 1024, files: 1 } }))
  preview(@CurrentAuth() auth: RequestAuth, @UploadedFile() file: Express.Multer.File, @Req() req: Request) {
    return this.svc.preview(auth.access, file, clientIp(req));
  }

  @RequirePermissions('data.import')
  @Get(':id')
  view(@CurrentAuth() auth: RequestAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.view(auth.access, id);
  }

  @RequirePermissions('data.import')
  @Get(':id/issues.csv')
  async issues(@CurrentAuth() auth: RequestAuth, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const csv = await this.svc.issuesCsv(auth.access, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="van-de-nhap-appsheet-${id.slice(0, 8)}.csv"`);
    res.send(csv);
  }

  @RequirePermissions('data.import')
  @Post(':id/commit')
  @HttpCode(200)
  commit(@CurrentAuth() auth: RequestAuth, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.svc.commit(auth.access, id, clientIp(req));
  }
}
