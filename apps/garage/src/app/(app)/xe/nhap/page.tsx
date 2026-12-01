'use client';

import { ImportWizard } from '@/components/import-wizard';
import { RequirePermission } from '@/components/require-permission';

export default function VehicleImportPage() {
  return (
    <RequirePermission permission="data.import">
      <ImportWizard kind="VEHICLES" back={{ href: '/xe', label: 'Xe' }} />
    </RequirePermission>
  );
}
