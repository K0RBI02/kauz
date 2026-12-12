import { initial } from './people';
import { AUTHOR_NAME } from '../lib/names';
import { useState } from 'react';
import { addComment, deleteComment, resolveComment } from '../lib/pages';
import { ago, useWatch } from './hooks';
import type { Ctx } from './platform';

type C = { id: string; body: string; author_id: string; author_name: string; created_at: string; resolved_at: string | null };

/** Kommentare zur Seite. Auch wer nur lesen darf, kann kommentieren. */
export function Comments({ pageId, ctx, onClose }: { pageId: string; ctx: Ctx; onClose: () => void }) {
  const rows = useWatch<C>(
    `SELECT c.id, c.body, c.author_id, ${AUTHOR_NAME}, c.created_at, c.resolved_at FROM comments c WHERE page_id = ? ORDER BY created_at`,
    [pageId]
  );
  const [text, setText] = useState('');
  const [showDone, setShowDone] = useState(false);
  const open = rows.filter((r) => !r.resolved_at);
  const done = rows.filter((r) => r.resolved_at);

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    await addComment(pageId, ctx.userId, ctx.name, t);
  };

  const item = (c: C) => (
    <div key={c.id} className="comment" data-done={!!c.resolved_at}>
      <div className="comment-head">
        <span className="avatar small">{initial(c.author_name || '?')}</span>
        <b>{c.author_name || 'Jemand'}</b>
        <span className="hint">{ago(c.created_at)}</span>
      </div>
      <p>{c.body}</p>
      <div className="comment-actions">
        <button className="btn" style={{ height: 28, fontSize: 13 }} onClick={() => resolveComment(c.id, !c.resolved_at)}>
          {c.resolved_at ? 'Wieder öffnen' : 'Erledigt'}
        </button>
        {c.author_id === ctx.userId && (
          <button className="btn danger" style={{ height: 28, fontSize: 13 }} onClick={() => deleteComment(c.id)}>
            Löschen
          </button>
        )}
      </div>
    </div>
  );

  return (
    <aside className="side" aria-label="Kommentare">
      <div className="side-head">
        <h2 className="serif" style={{ fontSize: 24 }}>
          Kommentare
        </h2>
        <button className="btn" onClick={onClose}>
          Schließen
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}
      >
        <textarea
          className="field"
          style={{ height: 80, padding: 10, resize: 'vertical' }}
          placeholder="Kommentar schreiben …"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              send();
            }
          }}
          aria-label="Kommentar"
        />
        <button className="btn dark" type="submit" disabled={!text.trim()} style={{ alignSelf: 'flex-end' }}>
          Kommentieren <span className="kbd" style={{ background: 'rgba(242, 243, 241,.15)', color: '#F2F3F1' }}>Strg ↵</span>
        </button>
      </form>
      {open.map(item)}
      {!open.length && <p className="hint">Noch keine offenen Kommentare.</p>}
      {done.length > 0 && (
        <button className="btn" style={{ marginTop: 12 }} onClick={() => setShowDone((v) => !v)}>
          {showDone ? 'Erledigte ausblenden' : `${done.length} erledigte anzeigen`}
        </button>
      )}
      {showDone && done.map(item)}
    </aside>
  );
}
