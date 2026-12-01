'use client';
import { useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { installOfflineClient } from '@/app/lib/offline-client';
import { changes, PendingChange, putChange, removeChange } from '@/app/lib/offline-store';

export default function OfflineProvider({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  const owner = session?.user?.email ?? 'guest';
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState(true);
  const [message, setMessage] = useState('Temporary storage lasts 7 days. Permanent saving is not guaranteed.');
  const [pending, setPending] = useState<PendingChange[]>([]);
  const syncRef = useRef<() => Promise<void>>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (status === 'loading') return;
    const client = installOfflineClient(() => ownerRef.current);
    syncRef.current = client.sync;
    setReady(true);
    return () => client.dispose();
  }, [status]);
  useEffect(() => {
    if (status === 'loading') return;
    let current = true;
    const refresh = async (event?: Event) => {
      const detail = (event as CustomEvent<string> | undefined)?.detail;
      if (detail) setMessage(detail);
      try { const items = await changes(owner); if (current) setPending(items); }
      catch { if (current) setMessage('Browser storage is unavailable. Changes cannot be saved locally.'); }
    };
    void refresh();
    void syncRef.current?.();
    window.addEventListener('paltaq-storage', refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => { current = false; clearInterval(timer); window.removeEventListener('paltaq-storage', refresh); };
  }, [owner, status]);
  useEffect(() => {
    if (notice && !dialog.current?.open) dialog.current?.showModal();
  }, [notice, ready]);
  const dismiss = () => { dialog.current?.close(); setNotice(false); };
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(pending, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'paltaq-temporary-changes.json'; anchor.click(); URL.revokeObjectURL(url);
  };
  return <>
    {ready ? children : <p className="p-6 text-zinc-800" role="status">Opening PaltaQ…</p>}
    <aside className="paltaq-storage-notice" aria-label="Project and storage status">
      <button className="paltaq-notice-link" onClick={() => setNotice(true)}>Project on hold</button>
      <span role="status">{message}</span>
      {pending.length > 0 && <details>
        <summary>{pending.length} temporary {pending.length === 1 ? 'change' : 'changes'}</summary>
        <p>Changes expire 7 days after submission. Sync requires this app to be open and the same account to be signed in.</p>
        <div className="paltaq-notice-actions"><button onClick={() => void syncRef.current?.()}>Retry sync</button><button onClick={download}>Download a copy</button></div>
        <ul>{pending.map(item => <li key={item.id}>
          <strong>{item.method} {new URL(item.url, 'https://paltaq.local').pathname.replace('/api/', '')}</strong>
          <details><summary>Review saved change</summary><pre className="paltaq-saved-change">{item.url}{'\n'}{item.body}</pre></details>
          <span>Expires {new Date(item.expiresAt).toLocaleString()} · {item.state === 'pending' ? 'Awaiting sync' : item.error}</span>
          {item.state === 'blocked' && <button onClick={async () => { await putChange({ ...item, state: 'pending', error: undefined }); await syncRef.current?.(); }}>Retry validation</button>}
          <button onClick={async () => { await removeChange(item.id); setPending(await changes(owner)); }}>Discard</button>
        </li>)}</ul>
      </details>}
    </aside>
    {notice && <dialog ref={dialog} className="paltaq-hold-dialog" aria-labelledby="hold-title" aria-describedby="hold-description" onCancel={event => { event.preventDefault(); dismiss(); }}>
      <h2 id="hold-title">PaltaQ is on hold</h2>
      <p id="hold-description">This project has been put on hold until further notice. You can continue using PaltaQ, but permanent saving is not guaranteed.</p>
      <p>If the database is unavailable, changes are saved only in this browser for <strong>7 days</strong>. They sync when the database returns, provided they have not expired and you reopen the app with the same account.</p>
      <p>Clearing browser data or using private browsing may erase temporary changes. During an outage, you may see older data or anonymized sample questions. Interactions with sample content stay local.</p>
      <button autoFocus className="paltaq-continue" onClick={dismiss}>I understand, continue</button>
    </dialog>}
  </>;
}
