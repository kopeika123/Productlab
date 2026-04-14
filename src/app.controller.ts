import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
  @Get('health')
  health() {
    return {
      ok: true,
      service: 'productlab-avito-stream',
      timestamp: new Date().toISOString(),
    };
  }
}
