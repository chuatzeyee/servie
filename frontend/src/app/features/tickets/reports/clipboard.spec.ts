import { copyImage, copyText } from './clipboard';

describe('clipboard', () => {
  let field: HTMLTextAreaElement;

  beforeEach(() => {
    field = document.createElement('textarea');
    field.value = 'Body text';
    document.body.appendChild(field);
  });

  afterEach(() => field.remove());

  it('copies text through the async clipboard when it works', async () => {
    const write = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
    const exec = spyOn(document, 'execCommand');
    expect(await copyText('Body text', field)).toBeTrue();
    expect(write).toHaveBeenCalledWith('Body text');
    expect(exec).not.toHaveBeenCalled();
  });

  it('falls back to selecting the field and execCommand("copy") when the clipboard refuses', async () => {
    spyOn(navigator.clipboard, 'writeText').and.rejectWith(new DOMException('denied', 'NotAllowedError'));
    let selected = '';
    const exec = spyOn(document, 'execCommand').and.callFake(() => {
      selected = field.value.slice(field.selectionStart, field.selectionEnd);
      return true;
    });
    expect(await copyText('Body text', field)).toBeTrue();
    expect(exec).toHaveBeenCalledWith('copy');
    expect(selected).toBe('Body text');
  });

  it('reports failure when neither route copies', async () => {
    spyOn(navigator.clipboard, 'writeText').and.rejectWith(new Error('no'));
    spyOn(document, 'execCommand').and.returnValue(false);
    expect(await copyText('Body text', field)).toBeFalse();
  });

  it('copies an image as a PNG clipboard item', async () => {
    const write = spyOn(navigator.clipboard, 'write').and.resolveTo();
    expect(await copyImage(new Blob(['png'], { type: 'image/png' }))).toBeTrue();
    const [items] = write.calls.mostRecent().args;
    expect(items[0].types).toEqual(['image/png']);
  });

  it('reports failure when the browser will not take an image', async () => {
    spyOn(navigator.clipboard, 'write').and.rejectWith(new DOMException('denied', 'NotAllowedError'));
    expect(await copyImage(new Blob(['png'], { type: 'image/png' }))).toBeFalse();
  });
});
