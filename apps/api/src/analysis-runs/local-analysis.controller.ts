import { Controller, ForbiddenException, Post, Req, Body } from '@nestjs/common';
import type { Request } from 'express';
import { LocalAnalysisService } from './local-analysis.service.js';

function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

@Controller('analysis-runs')
export class LocalAnalysisController {
  constructor(private readonly localAnalysis: LocalAnalysisService) {}

  @Post('local')
  create(@Req() request: Request, @Body() body: unknown) {
    if (!isLoopback(request.socket.remoteAddress)) throw new ForbiddenException('Local analysis is available only over a loopback connection.');
    return this.localAnalysis.create(body);
  }
}
