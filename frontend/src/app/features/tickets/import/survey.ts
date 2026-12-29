/** Whether a file holds ServiceNow's survey answers rather than tickets, by its columns, as the server knows them
 * (app.ticket_surveys.survey_columns). Their columns are always the same, so there is nothing to match. */
export function isSurvey(system: string, headers: readonly string[]): boolean {
  if (system !== 'servicenow') return false;
  const names = headers.map((header) => header.replaceAll('.', ' ').toLowerCase().trim().split(/\s+/).join(' '));
  return names.some((name) => name.endsWith('actual value'))
    && names.some((name) => name === 'instance' || name === 'assessment instance')
    && names.some((name) => name === 'metric' || name === 'question' || name.endsWith(' question'));
}
