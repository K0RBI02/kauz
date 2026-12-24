// Teile eines Dokuments beim Drucken/PDF abwählen. Ein Dokument mit Trennern (Abschnitten) besteht aus
// Teilen: dem Anfang bis zum ersten Trenner und je einem Teil pro Trenner. Vor dem Drucken fragt ein
// kleines Fenster, welche Teile mit sollen; abgewählte Teile werden nur im Ausdruck ausgeblendet.

/** div: Teil beginnt mit einem Trenner (idx[0] ist der Trenner) */
type Part = { label: string; idx: number[]; div?: boolean };

function editorRoot(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.kbody .ProseMirror, .ProseMirror.kbody');
}

function readParts(root: HTMLElement): Part[] {
  const kids = Array.from(root.children);
  const parts: Part[] = [{ label: '', idx: [] }];
  kids.forEach((el, i) => {
    const div = el.matches('[data-divider]') ? el : el.querySelector('[data-divider]');
    if (div) parts.push({ label: div.getAttribute('data-name') || 'Abschnitt', idx: [i], div: true });
    else parts[parts.length - 1].idx.push(i);
  });
  const first = parts[0];
  // Anfang nur, wenn dort etwas steht
  const hasText = first.idx.some((i) => (kids[i].textContent ?? '').trim() || kids[i].querySelector('table, svg, [data-sheet], [data-chart]'));
  if (!hasText) parts.shift();
  else first.label = 'Anfang';
  return parts;
}

function ask(parts: Part[], action: string): Promise<boolean[] | null> {
  return new Promise((done) => {
    const back = document.createElement('div');
    back.className = 'sk-back kparts-back';
    const box = document.createElement('div');
    box.className = 'kparts';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Abschnitte auswählen');
    const h = document.createElement('p');
    h.className = 'kparts-h';
    h.textContent = 'Was soll mit?';
    box.append(h);
    const boxes = parts.map((p) => {
      const l = document.createElement('label');
      l.className = 'kparts-row';
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.checked = true;
      const t = document.createElement('span');
      t.textContent = p.label;
      l.append(c, t);
      box.append(l);
      return c;
    });
    const row = document.createElement('div');
    row.className = 'kparts-btns';
    const no = document.createElement('button');
    no.className = 'kb kparts-no';
    no.textContent = 'Abbrechen';
    const ok = document.createElement('button');
    ok.className = 'kb kparts-ok';
    ok.textContent = action;
    row.append(no, ok);
    box.append(row);
    back.append(box);
    const close = (r: boolean[] | null) => {
      back.remove();
      document.removeEventListener('keydown', key, true);
      done(r);
    };
    const sync = () => (ok.disabled = !boxes.some((b) => b.checked));
    boxes.forEach((b) => b.addEventListener('change', sync));
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(null);
      }
    };
    document.addEventListener('keydown', key, true);
    no.onclick = () => close(null);
    ok.onclick = () => close(boxes.map((b) => b.checked));
    back.onclick = (e) => e.target === back && close(null);
    // Klicks im Fenster nicht an die Seite weiterreichen (die würde sie sonst abfangen)
    box.addEventListener('click', (e) => e.stopPropagation());
    document.body.append(back);
    setTimeout(() => ok.focus(), 0);
  });
}

/**
 * Vor dem Drucken: bei Trennern fragen, welche Teile mit sollen, und die anderen für den Ausdruck
 * ausblenden. Gibt eine Aufräum-Funktion zurück, oder null, wenn abgebrochen wurde.
 */
export async function prepareParts(action: string): Promise<(() => void) | null> {
  const root = editorRoot();
  if (!root || !root.querySelector('[data-divider]')) return () => {};
  const parts = readParts(root);
  if (parts.length < 2) return () => {};
  const pick = await ask(parts, action);
  if (!pick) return null;
  const hide = parts.filter((_p, k) => !pick[k]).flatMap((p) => p.idx);
  // Nur ein Abschnitt gewählt: dessen Trenner selbst nicht mit ausdrucken (er trennt ja nichts mehr)
  const chosen = parts.filter((_p, k) => pick[k]);
  if (chosen.length === 1 && chosen[0].div) hide.push(chosen[0].idx[0]);
  if (!hide.length) return () => {};
  const st = document.createElement('style');
  st.textContent = `@media print { ${hide.map((i) => `.ProseMirror > :nth-child(${i + 1})`).join(',')} { display: none !important; } }`;
  // der erste sichtbare Teil beginnt ohne Seitenumbruch
  const firstShown = parts.find((_p, k) => pick[k]);
  if (firstShown && !hide.includes(firstShown.idx[0])) st.textContent += `@media print { .ProseMirror > :nth-child(${firstShown.idx[0] + 1}) { break-before: auto !important; } }`;
  document.head.append(st);
  // kurz warten, damit die Seite neu gesetzt ist, bevor gedruckt wird
  await new Promise((r) => setTimeout(r, 60));
  return () => st.remove();
}
