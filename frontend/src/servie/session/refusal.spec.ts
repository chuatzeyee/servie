import { HttpErrorResponse } from '@angular/common/http';
import { refusalOf } from './refusal';

const said = (status: number, detail: unknown) => refusalOf(new HttpErrorResponse({ status, error: { detail } }));

describe('why nobody is let in', () => {
  it('is read from the function\'s own words', () => {
    expect(said(503, 'Servie is paused until 1 January 2027')).toEqual({ kind: 'paused', until: '1 January 2027' });
    expect(said(401, 'Invalid or expired token')).toEqual({ kind: 'signed-out' });
    expect(said(401, 'Account not active')).toEqual({ kind: 'inactive' });
    expect(said(403, 'This account is not in that organisation')).toEqual({ kind: 'not-added' });
    expect(said(403, 'This organisation is suspended')).toEqual({ kind: 'suspended' });
  });

  it('is left to the page when it is about something else', () => {
    expect(said(403, 'You don\'t have access to this. Ask an administrator')).toBeNull();
    expect(said(503, 'Servie is paused until <b>soon</b>')).toBeNull();
    expect(said(500, null)).toBeNull();
    expect(refusalOf(new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') }))).toBeNull();
    expect(refusalOf(new HttpErrorResponse({ status: 502, error: '<html>' }))).toBeNull();
  });
});
