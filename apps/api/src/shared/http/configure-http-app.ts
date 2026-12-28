import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { ProblemDetailsExceptionFilter } from './problem-details.filter.js';
import { requestContextMiddleware } from './request-context.storage.js';

/**
 * configureHttpApp
 *
 * Hem `main.ts` hem de Supertest E2E/API testlerinin birebir aynı HTTP
 * pipeline'ını (`/api/v1` prefix, `traceId` bağlamı, RFC 7807 `problem+json` filter
 * ve OpenAPI 3 dokümanı) kullanmasını sağlar.
 */
export function configureHttpApp(app: INestApplication): OpenAPIObject {
  app.use(requestContextMiddleware);
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());

  const openApiConfig = new DocumentBuilder()
    .setTitle('Keyzone ERP API')
    .setDescription(
      'Multi-tenant Modular ERP REST API (RFC 7807 problem+json, Cursor Pagination, Idempotent Commands)',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Short-lived access token carrying tenantId and permissions',
      },
      'bearer',
    )
    .build();

  const document = SwaggerModule.createDocument(app, openApiConfig);
  SwaggerModule.setup('api/docs', app, document);

  return document;
}
