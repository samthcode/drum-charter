import { ROLES, roleLabel } from '@/lib/model';

export const sectionTypeOptions = ROLES.map((role) => ({ value: role, label: roleLabel(role) }));
export const beatUnitOptions = [
  { value: 'quarter', label: 'Quarter note' },
  { value: 'dotted-quarter', label: 'Dotted quarter' },
  { value: 'eighth', label: 'Eighth note' },
  { value: 'half', label: 'Half note' },
];
