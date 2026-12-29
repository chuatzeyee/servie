import { isSurvey } from './survey';

describe('isSurvey', () => {
  const HEAD = ['Assessment instance', 'Metric', 'Actual value', 'Taken on'];
  it('knows ServiceNow\'s survey answers by their columns, also with the names of linked records', () => {
    expect(isSurvey('servicenow', HEAD)).toBeTrue();
    expect(isSurvey('servicenow', ['Instance', 'Metric.Question', 'Metric result.Actual  value'])).toBeTrue();
  });
  it('takes tickets, and files of other systems, for what they are', () => {
    expect(isSurvey('servicenow', ['Number', 'Description', 'Instance'])).toBeFalse();
    expect(isSurvey('zendesk', HEAD)).toBeFalse();
  });
});
