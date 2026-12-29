import { AppSettings } from '../../core/models';

/** A full settings payload for specs. */
export const APP_SETTINGS: AppSettings = {
  org_name: 'Northwind',
  short_name: 'Tech',
  division: '',
  timezone: 'Asia/Tokyo',
  fy_start_month: 4,
  banner: '',
  email_domains: ['example.com'],
  ticket_system_url: '',
  ticket_system_name: '',
  dataset_labels: { interaction: 'Walk-ups', incident: 'Incidents' },
  storage_label: 'Storage Device Management',
  weekly_recipient: '',
  weekly_label: 'Management Weekly Update',
  approval_required: true,
  session_hours: 12,
  default_profile_id: 1,
  modules_off: [],
  logo_uploaded: false,
  approval_optional: true,
};
