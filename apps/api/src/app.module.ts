import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { InventoryModule } from './modules/inventory/index.js';
import { JwtAuthGuard, PermissionGuard } from './shared/http/index.js';
import { PrismaDatabaseModule } from './shared/infrastructure/prisma/prisma-database.module.js';

@Module({
  imports: [PrismaDatabaseModule, InventoryModule],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionGuard,
    },
  ],
})
export class AppModule {}
