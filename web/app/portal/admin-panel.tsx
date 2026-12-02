'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { portalRequest } from './request';
import styles from './portal.module.css';

type Access = { operatorId: string; name: string; role: string; revoked: boolean };
type Store = {
  id: number; name: string; status: string; access: Access[];
  integrations: { id: string; revokedAt: string | null }[];
};
type Result = { stores: Store[]; next: number | null };
const sample: Store[] = [{
  id: 1, name: 'Casa Horizonte', status: 'ativo', integrations: [{ id: 'exemplo', revokedAt: null }],
  access: [{ operatorId: 'amostra', name: 'Renata Alves', role: 'writer', revoked: false }]
}];

export function AdminPanel({ demo }: { demo: boolean }) {
  const [stores, setStores] = useState<Store[]>(demo ? sample : []);
  const [selected, setSelected] = useState<number>(0);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(!demo);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const store = stores.find(entry => entry.id === selected) ?? stores[0];

  async function load(after = 0, signal?: AbortSignal) {
    const result = await portalRequest<Result>('/admin/stores?after=' + after, 'GET', undefined, signal);
    setStores(previous => after ? [...previous, ...result.stores] : result.stores);
    setNext(result.next);
  }

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    load(0, controller.signal).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [demo]);

  async function action(work: () => Promise<void>, done: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await work();
      setStatus(done);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!store) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const input = { subject: String(values.get('subject')), displayName: String(values.get('displayName')), role: String(values.get('role')) };
    void action(async () => {
      if (demo) {
        const entry = { operatorId: input.subject, name: input.displayName, role: input.role, revoked: false };
        setStores(values => values.map(row => row.id === store.id ? {
          ...row, access: [...row.access.filter(existing => existing.operatorId !== entry.operatorId), entry]
        } : row));
      } else {
        await portalRequest('/admin/stores/' + store.id + '/access', 'PUT', input);
        await load();
      }
      form.reset();
    }, 'Acesso salvo.');
  }

  function revoke(entry: Access) {
    if (!store) return;
    void action(async () => {
      if (demo) setStores(values => values.map(row => row.id === store.id
        ? { ...row, access: row.access.filter(item => item.operatorId !== entry.operatorId) } : row));
      else {
        await portalRequest('/admin/stores/' + store.id + '/access/' + encodeURIComponent(entry.operatorId), 'DELETE');
        await load();
      }
    }, 'Acesso revogado.');
  }

  return (
    <section className={styles.stack}>
      <div className={styles.bar}>
        <h2>Lojas e acessos</h2>
        {!demo && <button type="button" disabled={busy} onClick={() => void action(() => load(), 'Lista atualizada.')}>Atualizar</button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      {!store ? <p>{busy ? 'Consultando lojas…' : 'Nenhuma loja cadastrada para o piloto.'}</p> : (
        <>
          <label>Loja <select value={store.id} disabled={busy} onChange={event => setSelected(Number(event.target.value))}>
            {stores.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select></label>
          {next !== null && <button type="button" disabled={busy} onClick={() => void action(() => load(next), 'Mais lojas carregadas.')}>Carregar mais lojas</button>}
          <p className={styles.muted}>
            {store.status === 'ativo' ? 'Loja ativa' : 'Loja inativa'} · {store.integrations.filter(item => !item.revokedAt).length} integrações ativas
          </p>
          <ul className={styles.rows}>
            {store.access.map(entry => (
              <li key={entry.operatorId}>
                <span>{entry.name} · {entry.revoked ? 'revogado' : entry.role === 'writer' ? 'edição' : 'leitura'}</span>
                <button type="button" disabled={busy} onClick={() => revoke(entry)} aria-label={'Revogar acesso de ' + entry.name}>Revogar</button>
              </li>
            ))}
          </ul>
          {store.access.length === 0 && <p>Nenhum lojista autorizado.</p>}
          <form className={styles.form} onSubmit={grant}>
            <h3>Conceder acesso</h3>
            <label>Nome <input name="displayName" maxLength={100} required /></label>
            <label>Identificador da conta no provedor <input name="subject" maxLength={255} required /></label>
            <label>Permissão <select name="role"><option value="reader">Leitura</option><option value="writer">Edição</option></select></label>
            <button className={styles.primary} type="submit" disabled={busy}>Salvar acesso</button>
          </form>
        </>
      )}
    </section>
  );
}
