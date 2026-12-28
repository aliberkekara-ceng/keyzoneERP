import {
  Global,
  Inject,
  Injectable,
  Module,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';

export const PRISMA_CLIENT = Symbol('PRISMA_CLIENT');

@Injectable()
export class PrismaLifecycleManager implements OnModuleDestroy {
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
    private readonly pool: Pool | null,
  ) {}

  public async onModuleDestroy(): Promise<void> {
    await this.prisma.$disconnect();
    if (this.pool) {
      await this.pool.end();
    }
  }
}

const PG_POOL = Symbol('PG_POOL');

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: (): Pool => {
        const connectionString =
          process.env['DATABASE_URL'] ??
          'postgresql://postgres:postgres@localhost:5432/keyzone_erp';
        return new Pool({ connectionString });
      },
    },
    {
      provide: PRISMA_CLIENT,
      inject: [PG_POOL],
      useFactory: (pool: Pool): PrismaClient => {
        const adapter = new PrismaPg(pool);
        return new PrismaClient({ adapter });
      },
    },
    {
      provide: PrismaLifecycleManager,
      inject: [PRISMA_CLIENT, PG_POOL],
      useFactory: (prisma: PrismaClient, pool: Pool) =>
        new PrismaLifecycleManager(prisma, pool),
    },
  ],
  exports: [PRISMA_CLIENT],
})
export class PrismaDatabaseModule {}
