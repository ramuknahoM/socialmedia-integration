import { Module, Global } from '@nestjs/common';
import { MasterDatabaseService } from './master-database.service';
import { LineMasterDatabaseService } from './line-master-database.service';
import { TenantDatabaseService } from './tenant-database.service';

@Global()
@Module({
  providers: [MasterDatabaseService, LineMasterDatabaseService, TenantDatabaseService],
  exports: [MasterDatabaseService, LineMasterDatabaseService, TenantDatabaseService],
})
export class DatabaseModule {}

