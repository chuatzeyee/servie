import { hashOf, here, isAddress, linkTo, loadedAt, pageHash, placeOf } from './place';

describe('the place of a page', () => {
  afterEach(() => loadedAt(null));

  it('is an organisation and a path in it, with its query', () => {
    expect(placeOf('#/o/northwind/tickets?tab=1&x=a%2Fb')).toEqual({ address: 'northwind', path: '/tickets?tab=1&x=a%2Fb' });
    expect(placeOf('#/o/northwind')).toEqual({ address: 'northwind', path: '/' });
    expect(placeOf('#/o/northwind?a=1')).toEqual({ address: 'northwind', path: '/?a=1' });
  });

  it('is nobody\'s for the pages outside', () => {
    expect(placeOf('#/organisations')).toEqual({ address: null, path: '/organisations' });
    for (const hash of ['', '#', '#/', '#error=access_denied', '#section']) expect(placeOf(hash)).withContext(hash).toEqual({ address: null, path: '/' });
  });

  it('takes no address that the function would not', () => {
    for (const wrong of ['ab', 'a'.repeat(33), 'Northwind', 'north--wind', '-north', 'north-', 'no_rth', 'n%2Forth', '..', '']) {
      expect(isAddress(wrong)).withContext(wrong).toBeFalse();
      expect(placeOf(`#/o/${wrong}/tickets`)).withContext(wrong).toEqual({ address: null, path: '/' });
    }
    for (const right of ['abc', 'a'.repeat(32), 'north-wind-2']) expect(isAddress(right)).withContext(right).toBeTrue();
  });

  it('is written back as it was read', () => {
    for (const hash of ['#/o/northwind/tickets?tab=1', '#/o/northwind/', '#/register', '#/']) expect(hashOf(placeOf(hash))).toBe(hash);
    expect(pageHash('/admin?tab=people', 'northwind')).toBe('#/o/northwind/admin?tab=people');
  });

  it('stays what it was when the page was loaded', () => {
    loadedAt('#/o/northwind/board');
    history.replaceState(null, '', '#/o/harbour/board');
    expect(here()).toEqual({ address: 'northwind', path: '/board' });
    history.replaceState(null, '', location.pathname + location.search);
  });

  it('gives a whole address on this site', () => {
    expect(linkTo({ address: 'northwind', path: '/' })).toBe(new URL('#/o/northwind/', document.baseURI).href);
  });
});
