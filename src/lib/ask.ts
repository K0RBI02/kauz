type Look = 'main' | 'danger';

/**
 * Small dialog, looks like the one in printParts.ts. Works outside of React, so also before signing in.
 * Resolves to the chosen option, or to null after Esc or a click beside it.
 */
export function askUser<T extends string>(o: {
  title: string;
  text?: string;
  options: [value: T, label: string, look?: Look][];
  cancel?: string;
}): Promise<T | null> {
  return new Promise((done) => {
    const before = document.activeElement as HTMLElement | null;
    const back = document.createElement('div');
    back.className = 'sk-back kparts-back kask-back';
    const box = document.createElement('div');
    box.className = 'kparts kask';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', o.title);
    const h = document.createElement('p');
    h.className = 'kparts-h';
    h.textContent = o.title;
    box.append(h);
    if (o.text) {
      const t = document.createElement('p');
      t.className = 'kask-t';
      t.textContent = o.text;
      box.append(t);
    }
    const row = document.createElement('div');
    row.className = 'kparts-btns';
    const btns: HTMLButtonElement[] = [];
    const add = (label: string, cls: string, value: T | null) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `kb ${cls}`;
      b.textContent = label;
      b.onclick = () => close(value);
      row.append(b);
      btns.push(b);
      return b;
    };
    const close = (r: T | null) => {
      back.remove();
      document.removeEventListener('keydown', key, true);
      before?.focus?.({ preventScroll: true });
      done(r);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(null);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const i = btns.indexOf(document.activeElement as HTMLButtonElement);
        btns[(i + (e.shiftKey ? -1 : 1) + btns.length) % btns.length].focus();
      } else if (!box.contains(document.activeElement)) e.stopPropagation();
    };
    if (o.cancel) add(o.cancel, 'kparts-no', null);
    let first: HTMLButtonElement | undefined;
    for (const [value, label, look] of o.options) {
      const b = add(label, look === 'main' ? 'kparts-ok' : look === 'danger' ? 'kparts-no danger' : 'kparts-no', value);
      if (look === 'main') first = b;
    }
    box.append(row);
    back.append(box);
    back.onclick = (e) => e.target === back && close(null);
    box.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('keydown', key, true);
    document.body.append(back);
    setTimeout(() => (first ?? btns[0]).focus(), 0);
  });
}
