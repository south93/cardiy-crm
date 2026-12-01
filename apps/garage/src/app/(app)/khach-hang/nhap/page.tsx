'use client';

import { ImportWizard } from '@/components/import-wizard';
import { RequirePermission } from '@/components/require-permission';

export default function ImportPage() {
  return (
    <RequirePermission permission="data.import">
      <ImportWizard back={{ href: '/khach-hang', label: 'Khách hàng' }} />
    </RequirePermission>
  );
}
