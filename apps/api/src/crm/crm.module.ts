import { Module } from '@nestjs/common';
import { ImportsController } from '../imports/imports.controller';
import { ImportsService } from '../imports/imports.service';
import { LegacyImportController } from '../imports/legacy/legacy-import.controller';
import { LegacyImportService } from '../imports/legacy/legacy-import.service';
import { CustomersController, LookupController, VehiclesController } from './crm.controllers';
import { CustomersService } from './customers.service';
import { VehiclesService } from './vehicles.service';

@Module({
  controllers: [CustomersController, VehiclesController, LookupController, ImportsController, LegacyImportController],
  providers: [CustomersService, VehiclesService, ImportsService, LegacyImportService],
})
export class CrmModule {}
