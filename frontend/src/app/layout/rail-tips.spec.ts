import { TIP_Y, placeTip, tipY, trackRailTips } from './rail-tips';

describe('rail tips', () => {
  let host: HTMLElement;
  let nav: HTMLElement;
  let active: boolean;
  let stop: () => void;

  /** a short scrolling nav of 12 links, 40px each, like the rail on a laptop */
  beforeEach(() => {
    host = document.createElement('div');
    host.style.cssText = 'position: fixed; top: 50px; left: 0; width: 75px;';
    nav = document.createElement('nav');
    nav.style.cssText = 'display: flex; flex-direction: column; height: 200px; overflow-y: auto;';
    for (let i = 0; i < 12; i++) {
      const a = document.createElement('a');
      a.href = '#';
      a.setAttribute('aria-label', `Item ${i}`);
      a.style.cssText = 'display: flex; flex-shrink: 0; height: 40px;';
      a.innerHTML = '<span class="icon">I</span><span class="label">Item</span>';
      nav.appendChild(a);
    }
    host.appendChild(nav);
    document.body.appendChild(host);
    active = true;
    stop = trackRailTips(nav, () => active);
  });

  afterEach(() => {
    stop();
    host.remove();
  });

  const links = (): HTMLElement[] => Array.from(nav.querySelectorAll<HTMLElement>('a'));
  const middle = (el: HTMLElement): string => {
    const r = el.getBoundingClientRect();
    return `${Math.round(r.top + r.height / 2)}px`;
  };
  const tip = (el: HTMLElement): string => el.style.getPropertyValue(TIP_Y);
  const over = (el: Element): void => {
    el.dispatchEvent(new Event('pointerover', { bubbles: true }));
  };
  const scrollNav = async (top: number): Promise<void> => {
    nav.scrollTop = top;
    // the browser fires scroll on the next frame; wait for it
    await new Promise<void>((resolve) => nav.addEventListener('scroll', () => resolve(), { once: true }));
  };

  it('puts the tooltip level with the middle of the link', () => {
    expect(tipY({ top: 100, height: 40 })).toBe('120px');
    expect(tipY({ top: 99.6, height: 40.2 })).toBe('120px');
    expect(tipY({ top: -30, height: 40 })).toBe('-10px');
  });

  it('places one link from its own box', () => {
    const a = links()[3];
    placeTip(a);
    expect(tip(a)).toBe(middle(a));
    expect(tip(a)).toBe('190px');
  });

  it('places the link the pointer reaches, from any part of it', () => {
    const a = links()[2];
    over(a.querySelector('.icon')!);
    expect(tip(a)).toBe(middle(a));
    expect(tip(links()[1])).toBe('');
  });

  it('places the link that takes keyboard focus', () => {
    const a = links()[1];
    a.focus();
    expect(tip(a)).toBe(middle(a));
  });

  it('follows the links when the nav scrolls, so the tooltip stays beside its icon', async () => {
    const a = links()[4];
    over(a);
    expect(tip(a)).toBe('230px');
    await scrollNav(120);
    for (const link of links()) {
      expect(tip(link)).withContext(link.getAttribute('aria-label')!).toBe(middle(link));
    }
    expect(tip(a)).toBe('110px');
  });

  it('does nothing while the sidebar is expanded', async () => {
    active = false;
    over(links()[0]);
    links()[1].focus();
    await scrollNav(80);
    expect(links().map(tip).filter(Boolean)).toEqual([]);
  });

  it('ignores the nav itself and stops after teardown', () => {
    over(nav);
    expect(links().map(tip).filter(Boolean)).toEqual([]);
    stop();
    over(links()[0]);
    expect(tip(links()[0])).toBe('');
  });
});
