import { Controller, Get } from '@nestjs/common';
import { buildOpenApiDocument } from './openapi.js';

/** GET /api/v1/openapi.json: the public API, for tools such as Swagger UI or client generators. */
@Controller()
export class DocsController {
  private readonly document = buildOpenApiDocument();

  @Get('openapi.json')
  openapi(): Record<string, unknown> {
    return this.document;
  }
}
